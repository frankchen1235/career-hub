import path from 'node:path';
import {mkdir, open, readFile, unlink, lstat} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';

export function processIsAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {process.kill(pid, 0); return true;} catch (e) {return e.code !== 'ESRCH';}
}
async function rejectLinks(root) {
  for (const relative of ['.local', '.local/runtime.lock']) {
    try {if ((await lstat(path.join(root, relative))).isSymbolicLink()) throw Error('Runtime directories and locks cannot be symbolic links.');} catch (e) {if (e.code !== 'ENOENT') throw e;}
  }
}
export async function activeLease(root) {
  await rejectLinks(root);
  try {const lease = JSON.parse(await readFile(path.join(root, '.local', 'runtime.lock'), 'utf8')); return processIsAlive(lease.pid) ? lease : null;}
  catch (e) {if (e.code === 'ENOENT') return null; throw Error('The runtime lock could not be verified. Inspect it before continuing.');}
}
export async function acquireRuntimeLease(root, kind = 'server') {
  await rejectLinks(root);
  await mkdir(path.join(root, '.local'), {recursive: true, mode: 0o700});
  if ((await lstat(path.join(root, '.local'))).isSymbolicLink()) throw Error('Runtime directories cannot be symbolic links.');
  const file = path.join(root, '.local', 'runtime.lock');
  const token = randomUUID();
  for (let attempt = 0; attempt < 3; attempt++) {
    let handle;
    try {handle = await open(file, 'wx', 0o600);}
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (await activeLease(root)) throw Error('This user data directory is in use. Stop its server or migration before continuing.');
      await unlink(file).catch(e => {if (e.code !== 'ENOENT') throw e;});
      continue;
    }
    try {await handle.writeFile(JSON.stringify({pid: process.pid, token, kind, createdAt: new Date().toISOString()})); await handle.sync();} finally {await handle.close();}
    return async () => {
      let current;
      try {current = JSON.parse(await readFile(file, 'utf8'));} catch (e) {if (e.code === 'ENOENT') return; throw e;}
      if (current.token === token) await unlink(file);
    };
  }
  throw Error('Could not acquire the user data directory lock. Retry after the other process finishes.');
}
