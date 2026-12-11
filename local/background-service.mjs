import os from 'node:os';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {connectionRuntime} from './agent-connection.mjs';
import {serviceLabel} from '../scripts/service-macos.mjs';

const quote = value => "'" + String(value).replaceAll("'", "'\\''") + "'";
export function backgroundServiceCommands(runtime) {
  const prefix = ['/usr/bin/env', 'CAREER_HUB_DATA_DIR=' + runtime.dataRoot, 'PORT=' + new URL(runtime.origin).port,
    runtime.nodePath, path.join(runtime.appRoot, 'scripts/service-macos.mjs')];
  return Object.fromEntries(['install', 'status', 'restart', 'uninstall'].map(action => [action, [...prefix, action].map(quote).join(' ')]));
}

// Read-only inspection. Installing/removing a login item stays an explicit user action.
export async function backgroundServiceStatus(store, options = {}, dependencies = {}) {
  const runtime = connectionRuntime(store, options), supported = runtime.platform === 'darwin';
  const result = {supported, platform: runtime.platform, label: serviceLabel, url: runtime.origin,
    state: supported ? 'not_installed' : 'unsupported', installed: false, loaded: false, runningInBackground: false,
    commands: supported ? backgroundServiceCommands(runtime) : null,
    installerName: 'Install-CareerHub-Service.command', time: new Date().toISOString()};
  if (!supported) return result;
  const read = dependencies.readFile || readFile, run = dependencies.run || spawnSync;
  const plist = path.join(options.home || os.homedir(), 'Library/LaunchAgents', serviceLabel + '.plist');
  const domain = 'gui/' + (options.uid ?? process.getuid());
  try {
    try {await read(plist, 'utf8'); result.installed = true;} catch (e) {if (e.code !== 'ENOENT') throw e;}
    const job = run('/bin/launchctl', ['print', domain + '/' + serviceLabel], {encoding: 'utf8', timeout: 3000});
    if (job.error) throw job.error;
    if (job.status !== 0 && /permission|not permitted|access denied/i.test(job.stderr || '')) throw Error('Service inspection was denied.');
    result.loaded = job.status === 0;
    if (!result.installed && result.loaded) {
      result.state = 'conflict'; result.commands = null;
      result.message = 'A service with this name is loaded without its expected configuration. Inspect it before installing.';
      return result;
    }
    if (!result.installed) return result;
    const parsed = run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plist], {encoding: 'utf8', timeout: 3000});
    if (parsed.status !== 0) throw Error('The login configuration could not be inspected.');
    const prior = JSON.parse(parsed.stdout);
    const matches = prior.Label === serviceLabel && prior.WorkingDirectory === runtime.appRoot &&
      prior.ProgramArguments?.[0] === runtime.nodePath && prior.ProgramArguments?.[1] === path.join(runtime.appRoot, 'app/local-server.mjs') &&
      prior.EnvironmentVariables?.CAREER_HUB_DATA_DIR === runtime.dataRoot && prior.EnvironmentVariables?.PORT === new URL(runtime.origin).port &&
      prior.RunAtLoad === true && prior.KeepAlive === true;
    if (!matches) {
      result.state = 'conflict'; result.commands = null;
      result.message = 'The existing service does not match this workspace’s program, Node executable, data folder, port or login-startup settings. Review that installation before changing it.';
      return result;
    }
    result.runningInBackground = result.loaded && options.runningInBackground === true;
    result.startsAtLogin = prior.RunAtLoad === true;
    result.state = result.runningInBackground ? 'running' : 'registered';
    return result;
  } catch {
    return {...result, state: 'unknown', message: 'The background-service status could not be fully inspected. Use the status command in Terminal.'};
  }
}
