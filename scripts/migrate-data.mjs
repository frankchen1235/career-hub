import path from 'node:path';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdir, readdir, readFile, writeFile, lstat, copyFile, chmod} from 'node:fs/promises';
import {constants} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {APP_ROOT, physicalPath, resolveRuntimePaths} from '../local/runtime-paths.mjs';
import {activeLease, acquireRuntimeLease} from '../local/runtime-lease.mjs';

const entries = ['data', 'resumes', 'attachments', 'assignments', 'interview-prep', 'exports', 'backups', 'work', 'logs', '.local/submission-outbox'];
async function optionalStat(file) {try {return await lstat(file);} catch (e) {if (e.code === 'ENOENT') return null; throw e;}}
async function sha(file) {const digest = createHash('sha256'); for await (const chunk of createReadStream(file)) digest.update(chunk); return digest.digest('hex');}
async function manifest(root) {
  const result = [];
  async function walk(relative) {
    const file = path.join(root, relative), stat = await optionalStat(file);
    if (!stat) return;
    if (stat.isSymbolicLink()) throw Error('Migration refuses symbolic links in user data: ' + relative);
    if (stat.isDirectory()) {
      result.push({path: relative, type: 'directory'});
      for (const name of (await readdir(file)).sort()) await walk(path.join(relative, name));
    } else if (stat.isFile()) {
      if (['.write-lock', '.pending-transaction.json'].includes(path.basename(relative))) throw Error('Stop the old server and recover any interrupted save before migrating.');
      result.push({path: relative, type: 'file', bytes: stat.size, sha256: await sha(file)});
    } else throw Error('Migration supports only regular files and directories: ' + relative);
  }
  for (const entry of entries) {
    // Check each component; .local itself must not redirect to another workspace.
    const parts = entry.split('/');
    for (let i = 1; i <= parts.length; i++) if ((await optionalStat(path.join(root, ...parts.slice(0, i))))?.isSymbolicLink()) throw Error('Migration refuses symbolic links in user data.');
    await walk(entry);
  }
  return result;
}
async function validateRecords(root) {
  const base = path.join(root, 'data', '2026-fall');
  const apps = JSON.parse(await readFile(path.join(base, 'applications.json'), 'utf8'));
  const companies = JSON.parse(await readFile(path.join(base, 'companies.json'), 'utf8'));
  const resumes = JSON.parse(await readFile(path.join(base, 'resumes.json'), 'utf8'));
  const sessions = JSON.parse(await readFile(path.join(base, 'mock-sessions.json'), 'utf8'));
  if (apps.schemaVersion !== 1 || !Array.isArray(apps.applications) || !Array.isArray(companies.companies) || !Array.isArray(resumes.resumes) || !Array.isArray(sessions.sessions)) throw Error('Unsupported workspace data. No migration was performed.');
  const events = (await readFile(path.join(base, 'events.jsonl'), 'utf8')).split('\n').filter(Boolean);
  for (const event of events) JSON.parse(event);
  return {applications: apps.applications.length, resumes: resumes.resumes.length, sessions: sessions.sessions.length, events: events.length};
}
export async function migrateWorkspace({sourceRoot = APP_ROOT, dataRoot, appRoot = APP_ROOT, dryRun = false, env = process.env} = {}) {
  const paths = resolveRuntimePaths({appRoot, dataRoot, env});
  if (!path.isAbsolute(sourceRoot)) throw Error('The migration source must be an absolute path.');
  sourceRoot = physicalPath(sourceRoot);
  const relative = path.relative(sourceRoot, paths.dataRoot), reverse = path.relative(paths.dataRoot, sourceRoot);
  const overlaps = r => r === '' || r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r);
  if (overlaps(relative) || overlaps(reverse)) throw Error('Source and destination must be separate directories.');
  if (await optionalStat(paths.dataRoot)) throw Error('The destination already exists. Migration never merges or overwrites user data. Select a new directory.');
  if (dryRun) {
    if (await activeLease(sourceRoot)) throw Error('This user data directory is in use. Stop its server or migration before continuing.');
    const counts = await validateRecords(sourceRoot), files = await manifest(sourceRoot);
    return {dryRun: true, sourceRoot, dataRoot: paths.dataRoot, fileCount: files.filter(f => f.type === 'file').length, counts, sourcePreserved: true};
  }
  const releaseSource = await acquireRuntimeLease(sourceRoot, 'migration');
  let releaseTarget, reserved = false;
  const marker = path.join(paths.dataRoot, '.local', 'migration.json');
  try {
    const counts = await validateRecords(sourceRoot);
    const before = await manifest(sourceRoot);
    const fileCount = before.filter(f => f.type === 'file').length;
    await mkdir(path.dirname(paths.dataRoot), {recursive: true, mode: 0o700});
    await mkdir(paths.dataRoot, {mode: 0o700}); reserved = true;
    releaseTarget = await acquireRuntimeLease(paths.dataRoot, 'migration');
    const startedAt = new Date().toISOString();
    await writeFile(marker, JSON.stringify({state: 'copying', sourceRoot, startedAt}) + '\n', {mode: 0o600});
    for (const file of before) {
      const destination = path.join(paths.dataRoot, file.path);
      if (file.type === 'directory') await mkdir(destination, {recursive: true, mode: 0o700});
      else {await mkdir(path.dirname(destination), {recursive: true, mode: 0o700}); await copyFile(path.join(sourceRoot, file.path), destination, constants.COPYFILE_EXCL); await chmod(destination, 0o600);}
    }
    const after = await manifest(sourceRoot), copied = await manifest(paths.dataRoot);
    if (JSON.stringify(before) !== JSON.stringify(after) || JSON.stringify(before) !== JSON.stringify(copied)) throw Error('Files changed or did not match during migration. The source is preserved; this destination is blocked until reviewed.');
    await validateRecords(paths.dataRoot);
    const receipt = {state: 'verified', sourceRoot, dataRoot: paths.dataRoot, startedAt, verifiedAt: new Date().toISOString(), fileCount, counts, sourcePreserved: true, files: before};
    await writeFile(marker, JSON.stringify(receipt, null, 2) + '\n', {mode: 0o600});
    return {...receipt, files: undefined};
  } catch (e) {
    if (reserved) await writeFile(marker, JSON.stringify({state: 'needs_review', sourceRoot, reason: e.message}) + '\n', {mode: 0o600}).catch(() => {});
    throw e;
  } finally {if (releaseTarget) await releaseTarget(); await releaseSource();}
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2), options = {};
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '--dry-run') options.dryRun = true;
      else if (['--from', '--data-dir'].includes(args[i]) && args[i + 1]) options[args[i++] === '--from' ? 'sourceRoot' : 'dataRoot'] = args[i];
      else throw Error('Usage: npm run data:migrate -- [--dry-run] [--from ABSOLUTE_OLD_PROGRAM_DIR] [--data-dir ABSOLUTE_NEW_DATA_DIR]');
    }
    console.log(JSON.stringify(await migrateWorkspace(options), null, 2));
  } catch (e) {console.error(e.message); process.exitCode = 1;}
}
