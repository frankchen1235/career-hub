import path from 'node:path';
import {readFile, access, lstat, mkdir, writeFile, link, unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {resolveRuntimePaths, runtimeOrigin} from '../local/runtime-paths.mjs';

const assets = new URL('../skills/career-hub-agent/assets/', import.meta.url);
async function optionalStat(file) {try {return await lstat(file);} catch (e) {if (e.code === 'ENOENT') return null; throw e;}}
export async function setupAgent({dataRoot, dryRun = false, env = process.env} = {}) {
  const paths = resolveRuntimePaths({dataRoot, env});
  try {await access(path.join(paths.recordsDirectory, 'applications.json'));}
  catch (e) {if (e.code === 'ENOENT') throw Error('Initialize or migrate the selected Career Hub workspace first. No profile files were created.'); throw e;}
  const folder = path.join(paths.dataRoot, 'agent');
  const directory = await optionalStat(folder);
  if (directory && (!directory.isDirectory() || directory.isSymbolicLink())) throw Error('The private agent directory must be a real directory, not a file or symlink.');
  const plans = [];
  for (const name of ['application-profile', 'preferences', 'confirmed-answers']) {
    const content = JSON.parse(await readFile(new URL(name + '.template.json', assets), 'utf8'));
    plans.push({name: name + '.json', content});
  }
  plans.push({name: 'connection.json', content: {schemaVersion: 1, appDirectory: paths.appRoot, userDataDirectory: paths.dataRoot, origin: runtimeOrigin(env), agentCommand: 'node scripts/agent-local.mjs', mcpCommand: 'node scripts/mcp-local.mjs'}});
  for (const plan of plans) {
    plan.file = path.join(folder, plan.name);
    const current = await optionalStat(plan.file);
    if (current && (!current.isFile() || current.isSymbolicLink())) throw Error('An existing private configuration path is not a regular file: ' + plan.name);
    plan.action = current ? 'preserve' : 'create';
  }
  if (dryRun) return {dryRun: true, userDataDirectory: paths.dataRoot, files: plans.map(({file, action}) => ({file, action})), installed: false, externalActionsStarted: false};
  await mkdir(folder, {recursive: true, mode: 0o700});
  if ((await lstat(folder)).isSymbolicLink()) throw Error('The private agent directory cannot be a symlink.');
  const created = [], preserved = [];
  for (const plan of plans) {
    if (plan.action === 'preserve') {preserved.push(plan.file); continue;}
    const temp = path.join(folder, '.setup-' + randomUUID());
    try {
      await writeFile(temp, JSON.stringify(plan.content, null, 2) + '\n', {flag: 'wx', mode: 0o600});
      try {await link(temp, plan.file); created.push(plan.file);}
      catch (e) {if (e.code !== 'EEXIST') throw e; preserved.push(plan.file);}
    } finally {await unlink(temp).catch(() => {});}
  }
  return {prepared: true, userDataDirectory: paths.dataRoot, created, preserved, installed: false, externalActionsStarted: false, next: 'Complete the private profile/preferences/answers using confirmed facts, then add the public skill to your host using its supported installation flow. No connection or application permission is implied.'};
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2); let dataRoot;
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '--data-dir' && args[i + 1]) dataRoot = args[++i];
      else if (args[i] !== '--dry-run') throw Error('Usage: npm run agent:setup -- [--dry-run] [--data-dir ABSOLUTE_USER_DATA_DIR]');
    }
    console.log(JSON.stringify(await setupAgent({dataRoot, dryRun: args.includes('--dry-run')}), null, 2));
  } catch (e) {console.error(e.message); process.exitCode = 1;}
}
