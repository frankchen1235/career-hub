import {readFile, writeFile, mkdir, rename, unlink, access} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {resolveRuntimePaths, assertRuntimeIdentity, ensureDataRoot, agentFilePath} from '../local/runtime-paths.mjs';

export const serviceLabel = 'com.careerhub.public';
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
function plistValue(value) {
  if (Array.isArray(value)) return '<array>' + value.map(plistValue).join('') + '</array>';
  if (typeof value === 'boolean') return value ? '<true/>' : '<false/>';
  if (Number.isInteger(value)) return '<integer>' + value + '</integer>';
  if (value && typeof value === 'object') return '<dict>' + Object.entries(value).map(([k, v]) => '<key>' + escape(k) + '</key>' + plistValue(v)).join('') + '</dict>';
  return '<string>' + escape(value) + '</string>';
}
export function launchAgentDefinition({root, dataRoot, nodePath, userHome, port = 5174}) {
  if (![root, nodePath, userHome].every(path.isAbsolute) || !Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Absolute paths and a valid unprivileged port are required.');
  const paths = resolveRuntimePaths({appRoot: root, dataRoot, home: userHome, platform: 'darwin', env: {}});
  root = paths.appRoot;
  dataRoot = paths.dataRoot;
  const logDir = paths.logsDirectory;
  return {Label: serviceLabel, ProgramArguments: [nodePath, path.join(root, 'app/local-server.mjs')],
    WorkingDirectory: root, RunAtLoad: true, KeepAlive: true, ThrottleInterval: 10,
    ProcessType: 'Background', ExitTimeOut: 15, Umask: 63,
    StandardOutPath: path.join(logDir, 'stdout.log'), StandardErrorPath: path.join(logDir, 'stderr.log'),
    EnvironmentVariables: {CAREER_HUB_DATA_DIR: dataRoot, CAREER_HUB_SERVICE: 'launchd', PORT: String(port),
      PATH: path.dirname(nodePath) + ':/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin'}};
}
export const launchAgentXML = definition => '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">' + plistValue(definition) + '</plist>\n';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function optionalRead(file) {try {return await readFile(file, 'utf8');} catch (e) {if (e.code === 'ENOENT') return null; throw e;}}
function command(program, args, optional = false) {
  const r = spawnSync(program, args, {encoding: 'utf8', timeout: 30000, maxBuffer: 2_000_000});
  if (!optional && r.status !== 0) throw Error((r.stderr || r.stdout || r.error?.message || program + ' failed').trim());
  return r;
}
export async function manageService(action, {root, dataRoot, nodePath = process.execPath, userHome = os.homedir(), port = 5174, previewPath} = {}) {
  const paths = resolveRuntimePaths({appRoot: root, dataRoot, home: userHome});
  root = paths.appRoot;
  dataRoot = paths.dataRoot;
  const definition = launchAgentDefinition({root, dataRoot, nodePath, userHome, port});
  const xml = launchAgentXML(definition);
  if (action === 'preview') {
    const file = agentFilePath(paths, previewPath || 'work/career-hub-service.plist', {output: true});
    if (!file.startsWith(dataRoot + path.sep + 'work' + path.sep)) throw Error('Preview must stay inside the user data work/ directory.');
    await ensureDataRoot(paths);
    await mkdir(path.dirname(file), {recursive: true, mode: 0o700});
    await writeFile(file, xml, {mode: 0o600});
    console.log(JSON.stringify({prepared: file, installed: false, definition}, null, 2));
    return;
  }
  if (process.platform !== 'darwin') throw Error('This service installer is for macOS.');
  const domain = 'gui/' + process.getuid();
  const target = domain + '/' + serviceLabel;
  const plist = path.join(userHome, 'Library', 'LaunchAgents', serviceLabel + '.plist');
  const prior = await optionalRead(plist);
  if (prior) {
    const parsed = command('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plist]);
    const existing = JSON.parse(parsed.stdout);
    if (existing.WorkingDirectory !== root || existing.ProgramArguments?.[1] !== path.join(root, 'app/local-server.mjs')) {
      throw Error('The Career Hub service belongs to another project. It has not been changed.');
    }
  }
  const loaded = command('/bin/launchctl', ['print', target], true).status === 0;
  if (loaded && !prior) throw Error('A service with this label is loaded without its expected plist. Inspect it before changing it.');
  async function health() {
    let r;
    try {r = await fetch('http://127.0.0.1:' + port + '/api/health', {signal: AbortSignal.timeout(2000), redirect: 'error'});} catch (e) {
      if (e.cause?.code === 'ECONNREFUSED') return null;
      throw Error('Cannot verify the local server: ' + (e.cause?.code || e.message));
    }
    if (!r.ok) throw Error('Another server is using the Career Hub port.');
    const p = await r.json();
    assertRuntimeIdentity(p, paths);
    return p;
  }
  if (action === 'status') {
    let active, problem;
    try {active = await health();} catch (e) {problem = e.message;}
    console.log(JSON.stringify({installed: !!prior, loaded, programDirectory: root, userDataDirectory: dataRoot, logsDirectory: paths.logsDirectory, url: 'http://127.0.0.1:' + port, health: active || null, error: problem}, null, 2));
    return;
  }
  if (['stop', 'uninstall'].includes(action)) {
    if (loaded) command('/bin/launchctl', ['bootout', target]);
    if (action === 'uninstall' && prior) await unlink(plist);
    console.log(action === 'stop' ? 'Career Hub background service stopped. Login startup is still configured.' : 'Career Hub background service uninstalled. Applications and resumes are retained.');
    return;
  }
  if (!['install', 'restart', 'start'].includes(action)) throw Error('Commands: install, status, start, stop, restart, uninstall, preview.');
  if (action === 'start' && loaded) {console.log('Career Hub service is already loaded.'); return;}
  if (action !== 'install' && !prior) throw Error('Install the service first.');
  await access(nodePath);
  await access(path.join(paths.recordsDirectory, 'applications.json'));
  await ensureDataRoot(paths);
  const built = spawnSync(nodePath, ['scripts/build.mjs'], {cwd: root, stdio: 'inherit'});
  if (built.status !== 0) throw Error('Build failed; existing service has not been stopped.');
  // Only terminate a verified foreground instance of this exact project.
  const active = await health();
  let foregroundPid;
  if (active && !loaded) {
    const listeners = command('/usr/sbin/lsof', ['-nP', '-t', '-iTCP:' + port, '-sTCP:LISTEN']).stdout.trim().split(/\s+/).filter(Boolean);
    if (listeners.length !== 1 || !/^\d+$/.test(listeners[0])) throw Error('Cannot uniquely identify the current server; close its Terminal first.');
    foregroundPid = Number(listeners[0]);
    const cmd = command('/bin/ps', ['-p', String(foregroundPid), '-o', 'command=']).stdout;
    const cwd = command('/usr/sbin/lsof', ['-a', '-p', String(foregroundPid), '-d', 'cwd', '-Fn']).stdout.split('\n').find(s => s.startsWith('n'))?.slice(1);
    if (cwd !== root || !cmd.includes('app/local-server.mjs') || !/node(?:\s|$)/.test(cmd)) throw Error('Current listener is not a verified Career Hub process; it has not been stopped.');
  }
  agentFilePath(paths, 'logs/stdout.log', {output: true});
  agentFilePath(paths, 'logs/stderr.log', {output: true});
  agentFilePath(paths, '.local/service/installation.json', {output: true});
  const logDir = path.dirname(definition.StandardOutPath);
  // Register the optional service; logs and its receipt stay in the selected user data directory.
  await mkdir(path.dirname(plist), {recursive: true, mode: 0o700});
  await mkdir(logDir, {recursive: true, mode: 0o700});
  const temp = plist + '.tmp-' + process.pid;
  await writeFile(temp, xml, {mode: 0o600});
  command('/usr/bin/plutil', ['-lint', temp]);
  let priorStopped = false, replaced = false, registered = false;
  try {
    if (loaded) {command('/bin/launchctl', ['bootout', target]); priorStopped = true;}
    if (foregroundPid) process.kill(foregroundPid, 'SIGTERM');
    if (active) {
      let stopped = false;
      for (let n = 0; n < 15; n++) {await sleep(500); if (!await health()) {stopped = true; break;}}
      if (!stopped) throw Error('Existing server did not stop; no second server was started.');
    }
    await rename(temp, plist); replaced = true;
    command('/bin/launchctl', ['enable', target]);
    command('/bin/launchctl', ['bootstrap', domain, plist]); registered = true;
    let ready;
    for (let n = 0; n < 20; n++) {await sleep(500); const p = await health(); if (p?.service === 'launchd') {ready = p; break;}}
    if (!ready) throw Error('Service did not become healthy. Check ' + definition.StandardErrorPath + '. macOS may require approval for background access to the project folder.');
    if (command('/bin/launchctl', ['print', target], true).status !== 0) throw Error('Service health is available but launchd registration could not be verified.');
    const receipt = {installed: true, label: serviceLabel, plist, nodePath, root, dataRoot, port, verifiedAt: new Date().toISOString(), pid: ready.pid};
    await mkdir(path.join(dataRoot, '.local/service'), {recursive: true, mode: 0o700});
    await writeFile(path.join(dataRoot, '.local/service/installation.json'), JSON.stringify(receipt, null, 2) + '\n', {mode: 0o600});
    console.log('\nCareer Hub background service installed and verified successfully. You can close Terminal.\nhttp://127.0.0.1:' + port + '\nStarts automatically when you sign in to your Mac; confirmed submission requests continue to synchronize.');
  } catch (e) {
    if (registered) command('/bin/launchctl', ['bootout', target], true);
    if (replaced && prior) {
      await writeFile(plist, prior, {mode: 0o600});
    } else if (replaced) await unlink(plist).catch(() => {});
    if (priorStopped) command('/bin/launchctl', ['bootstrap', domain, plist], true);
    throw e;
  } finally {await unlink(temp).catch(() => {});}
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  try {await manageService(process.argv[2] || 'status', {root, dataRoot: process.env.CAREER_HUB_DATA_DIR, port: Number(process.env.PORT || 5174)});} catch (e) {console.error(e.message); process.exitCode = 1;}
}
