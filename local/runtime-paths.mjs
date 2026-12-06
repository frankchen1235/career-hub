import path from 'node:path';
import os from 'node:os';
import {existsSync, realpathSync, readFileSync, lstatSync} from 'node:fs';
import {mkdir, writeFile, rename, unlink, lstat} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

export const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const contains = (parent, child) => {const relative = path.relative(parent, child); return relative === '' || !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative);};
// Resolve existing ancestors too: a symlink must not put runtime data back in the source tree.
export function physicalPath(value) {
  let current = path.resolve(value);
  const missing = [];
  while (!existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    missing.unshift(path.basename(current));
    current = parent;
  }
  return path.join(realpathSync(current), ...missing);
}
export function defaultDataRoot({platform = process.platform, home = os.homedir(), env = process.env} = {}) {
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'CareerHubPublic');
  if (platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'CareerHubPublic');
  return path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'career-hub-public');
}
export function workspaceLocationFile(options = {}) {
  return path.join(defaultDataRoot(options), '.local', 'workspace-location.json');
}
function savedDataRoot(options) {
  const file = workspaceLocationFile(options);
  if (!existsSync(file)) return undefined;
  try {
    if (lstatSync(path.dirname(file)).isSymbolicLink() || lstatSync(file).isSymbolicLink()) throw Error('Symbolic link.');
    const value = JSON.parse(readFileSync(file, 'utf8'));
    if (value.schemaVersion !== 1 || typeof value.dataRoot !== 'string' || !path.isAbsolute(value.dataRoot)) throw Error('Invalid location.');
    return value.dataRoot;
  } catch {throw Error('The saved workspace location could not be read. Set CAREER_HUB_DATA_DIR to an explicit absolute path to recover.');}
}
export async function rememberDataRoot(dataRoot, options = {}) {
  const env = options.env ?? process.env;
  // Explicit environment settings always win and are never changed by the UI.
  if (env.CAREER_HUB_DATA_DIR) return;
  const paths = resolveRuntimePaths({...options, dataRoot, env});
  const file = workspaceLocationFile({...options, env}), folder = path.dirname(file);
  await mkdir(folder, {recursive: true, mode: 0o700});
  if ((await lstat(folder)).isSymbolicLink()) throw Error('The workspace location directory cannot be a symbolic link.');
  const temp = file + '.tmp-' + randomUUID();
  try {
    await writeFile(temp, JSON.stringify({schemaVersion: 1, dataRoot: paths.dataRoot}, null, 2) + '\n', {flag: 'wx', mode: 0o600});
    await rename(temp, file);
  } finally {await unlink(temp).catch(e => {if (e.code !== 'ENOENT') throw e;});}
}
export function resolveRuntimePaths({appRoot = APP_ROOT, dataRoot, platform, home, env = process.env} = {}) {
  if (env.CAREER_DESK_ROOT) throw Error('CAREER_DESK_ROOT is no longer supported in the product. Set CAREER_HUB_DATA_DIR to an absolute user data directory outside the program directory.');
  appRoot = physicalPath(appRoot);
  const selected = dataRoot ?? env.CAREER_HUB_DATA_DIR ?? savedDataRoot({platform, home, env}) ?? defaultDataRoot({platform, home, env});
  if (typeof selected !== 'string' || !path.isAbsolute(selected)) throw Error('CAREER_HUB_DATA_DIR must be an absolute path.');
  dataRoot = physicalPath(selected);
  if (contains(appRoot, dataRoot) || contains(dataRoot, appRoot)) throw Error('The user data directory must be separate from the program directory (neither inside it nor its parent).');
  try {if (lstatSync(path.join(dataRoot, '.local')).isSymbolicLink()) throw Error('Runtime directories cannot be symbolic links.');} catch (e) {if (e.code !== 'ENOENT') throw e;}
  const marker = path.join(dataRoot, '.local', 'migration.json');
  if (existsSync(marker)) {
    let state;
    try {state = JSON.parse(readFileSync(marker, 'utf8')).state;} catch {throw Error('Migration receipt cannot be read. Review the user data directory before starting.');}
    if (state !== 'verified') throw Error('User data migration is incomplete. The source is preserved. Review this destination before starting or select a new destination for migration.');
  }
  return {appRoot, dataRoot, recordsDirectory: path.join(dataRoot, 'data', '2026-fall'), outboxDirectory: path.join(dataRoot, '.local', 'submission-outbox'), logsDirectory: path.join(dataRoot, 'logs'), workDirectory: path.join(dataRoot, 'work')};
}
export async function ensureDataRoot(paths) {
  await mkdir(paths.dataRoot, {recursive: true, mode: 0o700});
  return paths;
}
export function runtimeOrigin(env = process.env) {
  const port = Number(env.PORT || 5174);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid port.');
  return 'http://127.0.0.1:' + port;
}
export function assertRuntimeIdentity(body, paths) {
  if (body?.ok !== true || body.userDataDirectory !== paths.dataRoot || body.appDirectory !== paths.appRoot || body.directory !== paths.recordsDirectory) throw Error('The server on this port belongs to a different program or user data directory. No operation was sent. Use the same CAREER_HUB_DATA_DIR and PORT for the service and agent.');
}
export async function runtimeRequest(paths, origin, endpoint, options = {}) {
  const health = await fetch(origin + '/api/health', {redirect: 'error', signal: AbortSignal.timeout(20000), headers: {Origin: origin}});
  if (!health.ok) throw Error('Cannot verify the Career Hub user data directory.');
  assertRuntimeIdentity(await health.json(), paths);
  const headers = new Headers(options.headers);
  headers.set('Origin', origin);
  headers.set('x-career-hub-data-directory', encodeURIComponent(paths.dataRoot));
  return fetch(origin + endpoint, {...options, redirect: 'error', signal: AbortSignal.timeout(20000), headers});
}

export function agentFilePath(paths, value, {output = false} = {}) {
  if (typeof value !== 'string' || !value) throw Error('A file path is required.');
  const absolute = path.isAbsolute(value);
  const file = physicalPath(absolute ? value : path.resolve(paths.dataRoot, value));
  if ((!absolute || output) && (!contains(paths.dataRoot, file) || file === paths.dataRoot)) throw Error('Agent working files must stay inside the user data directory.');
  return file;
}
