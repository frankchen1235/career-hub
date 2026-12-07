import {isActiveResume} from '../shared/job-categories.mjs';
import path from 'node:path';
import os from 'node:os';
import {access, readdir, stat} from 'node:fs/promises';
import {JsonStore, problem} from './json-store.mjs';
import {resolveRuntimePaths, defaultDataRoot, physicalPath, rememberDataRoot} from './runtime-paths.mjs';
import {acquireRuntimeLease} from './runtime-lease.mjs';
import {initializeWorkspace} from '../scripts/init-workspace.mjs';
import {candidateSettings} from './candidate-settings.mjs';

export async function browseDirectories(value, {home = os.homedir()} = {}) {
  if (value && (typeof value !== 'string' || !path.isAbsolute(value))) throw problem('Choose an absolute folder path.');
  const directory = physicalPath(value || home);
  let entries;
  try {entries = await readdir(directory, {withFileTypes: true});} catch {throw problem('This folder cannot be opened. Choose another folder.');}
  return {directory, parent: path.dirname(directory), home: physicalPath(home), separator: path.sep, folders: entries.filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => ({name: e.name, path: path.join(directory, e.name)})).sort((a, b) => a.name.localeCompare(b.name))};
}
export async function openWorkspace({paths = resolveRuntimePaths(), env = process.env, remember = rememberDataRoot} = {}) {
  let selected = paths, store = null, release = null, starting = false;
  async function attach() {
    const unlock = await acquireRuntimeLease(selected.dataRoot);
    try {const next = new JsonStore(selected.dataRoot); await next.read(); store = next; release = unlock;}
    catch (e) {await unlock(); throw e;}
  }
  try {await access(path.join(selected.recordsDirectory, 'applications.json')); await attach();}
  catch (e) {if (e.code !== 'ENOENT') throw e;}
  async function status() {
    const current = store ? await store.read() : null, candidate = store ? await candidateSettings(store) : null;
    let legacyData = false;
    if (!store) {
      try {await access(path.join(selected.appRoot, 'data/2026-fall/applications.json')); legacyData = true;} catch (e) {if (e.code !== 'ENOENT') throw e;}
    }
    return {initialized: !!store, required: !store || !current.applications.onboarding?.completedAt && (!current.applications.applications.length || !!current.applications.onboarding?.startedAt), dataDirectory: selected.dataRoot, defaultDirectory: physicalPath(defaultDataRoot()), directoryLocked: !!store || !!env.CAREER_HUB_DATA_DIR, legacyData, settings: store ? await store.getWorkspaceSettings() : null, candidate, resumes: current?.resumes.resumes.filter(isActiveResume) || []};
  }
  async function start(value) {
    if (starting) throw problem('Workspace setup is already in progress. Retry in a moment.', 409);
    starting = true;
    try {
      let next;
      try {next = resolveRuntimePaths({appRoot: selected.appRoot, dataRoot: value, env});} catch (e) {throw problem(e.message);}
      if (store) {
        if (next.dataRoot !== selected.dataRoot) throw problem('This workspace is already open. Moving existing data requires the storage migration workflow.', 409);
        return status();
      }
      if (env.CAREER_HUB_DATA_DIR && next.dataRoot !== selected.dataRoot) throw problem('This launch has an explicit data directory. Use that directory or restart without the override.');
      if ((await status()).legacyData) throw problem('This older product copy contains data. Stop the server and run npm run data:migrate before continuing.', 409);
      let entries = [];
      try {entries = await readdir(next.dataRoot);} catch (e) {if (e.code !== 'ENOENT') throw problem('This data folder is not accessible.');}
      if (entries.some(name => name !== '.local')) throw problem('Choose a new or empty folder. Existing data will never be overwritten or imported automatically.', 409);
      if (entries.includes('.local')) {
        const meta = await readdir(path.join(next.dataRoot, '.local'));
        if (meta.some(name => name !== 'workspace-location.json')) throw problem('This folder contains runtime data. Choose another empty folder.', 409);
      }
      // Validate access before initializing; no directory is created merely by opening the app.
      let ancestor = path.dirname(next.dataRoot);
      for (;;) {try {if (!(await stat(ancestor)).isDirectory()) throw problem('Choose a folder with a valid parent.'); break;} catch (e) {if (e.code !== 'ENOENT') throw e; ancestor = path.dirname(ancestor);}}
      await initializeWorkspace(next.dataRoot);
      selected = next; await attach();
      try {await remember(selected.dataRoot, {appRoot: selected.appRoot, env});}
      catch {return {...await status(), locationWarning: 'Your workspace was created, but its location could not be remembered. Retry saving the location before leaving setup.'};}
      return status();
    } finally {starting = false;}
  }
  return {get paths() {return selected;}, get store() {return store;}, status, start,
    remember: () => remember(selected.dataRoot, {appRoot: selected.appRoot, env}),
    close: async () => {if (release) {await release(); release = null;}}};
}
