import {workspaceSettings} from '../shared/workspace-settings.mjs';
import path from 'node:path';
import {readFile, access} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {JsonStore} from '../local/json-store.mjs';
import {APP_ROOT, resolveRuntimePaths, ensureDataRoot, physicalPath} from '../local/runtime-paths.mjs';
import {acquireRuntimeLease} from '../local/runtime-lease.mjs';

const appRoot = APP_ROOT;
export async function initializeWorkspace(root, {demo = false} = {}) {
  const paths = resolveRuntimePaths({dataRoot: root});
  await ensureDataRoot(paths);
  const release = await acquireRuntimeLease(paths.dataRoot, 'initialization');
  try {
    const snapshot = demo ? JSON.parse(await readFile(path.join(appRoot, 'examples/demo-snapshot.json'), 'utf8')) : {source: {name: 'Local workspace', version: '0', kind: 'local_json'}, applications: []};
    const events = demo ? JSON.parse(await readFile(path.join(appRoot, 'examples/demo-events.json'), 'utf8')) : [];
    snapshot.workspaceSettings = workspaceSettings(snapshot, {fresh: true});
    const store = new JsonStore(paths.dataRoot);
    const result = await store.initialize({snapshot, events, sessions: [], resumes: []});
    return {initialized: true, demo, applicationCount: result.count, directory: store.dataDir, userDataDirectory: paths.dataRoot, next: 'npm start'};
  } finally {await release();}
}
if (process.argv[1] && physicalPath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    let dataRoot;
    for (let i=0;i<args.length;i++) {
      if (args[i] === '--data-dir' && args[i+1]) dataRoot = args[++i];
      else if (args[i] !== '--demo') throw Error('Usage: node scripts/init-workspace.mjs [--demo] [--data-dir ABSOLUTE_DIR]');
    }
    if (!dataRoot && !process.env.CAREER_HUB_DATA_DIR) {
      try {await access(path.join(appRoot, 'data/2026-fall/applications.json')); throw Error('This older product copy contains local data. Stop its server, then run npm run data:migrate instead of creating a separate empty workspace.');} catch (e) {if (e.code !== 'ENOENT') throw e;}
    }
    console.log(JSON.stringify(await initializeWorkspace(resolveRuntimePaths({dataRoot}).dataRoot, {demo: args.includes('--demo')}), null, 2));
  } catch (e) {
    console.error(e.message);
    console.error('Existing workspaces are never overwritten. Use an empty user data directory for the demo, or open outputs/CareerHub.html for a standalone fictional preview.');
    process.exitCode = 1;
  }
}
