import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {spawn, spawnSync} from 'node:child_process';
import {mkdtemp, rm, readFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {APP_ROOT, physicalPath} from '../local/runtime-paths.mjs';
import {initializeWorkspace} from '../scripts/init-workspace.mjs';
import {setupAgent} from '../scripts/setup-agent.mjs';

async function availablePort() {const listener = http.createServer(); try {listener.listen(0, '127.0.0.1'); await once(listener, 'listening'); const port = listener.address().port; await new Promise(resolve => listener.close(resolve)); return port;} catch (e) {listener.close(); throw e;}}
test('the real local MCP and CLI verify a challenge through HTTP without creating applications or granting external capabilities', {timeout: 20000}, async t => {
  let port;
  try {port = await availablePort();} catch (e) {if (['EPERM', 'EACCES'].includes(e.code) && process.env.CAREER_HUB_REQUIRE_LOOPBACK !== '1') {t.skip('This environment cannot bind a loopback listener.'); return;} throw e;}
  const base = physicalPath(await mkdtemp(path.join(os.tmpdir(), 'career-connect-http-'))), dataRoot = path.join(base, 'workspace');
  await initializeWorkspace(dataRoot); await setupAgent({dataRoot});
  const profileFile = path.join(dataRoot, 'agent/application-profile.json'), profile = await readFile(profileFile);
  const env = {...process.env, CAREER_HUB_DATA_DIR: dataRoot, PORT: String(port)}; delete env.CAREER_DESK_ROOT;
  const origin = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, [path.join(APP_ROOT, 'app/local-server.mjs')], {env, cwd: base, stdio: ['ignore', 'pipe', 'pipe']});
  let log = ''; child.stdout.on('data', b => {log += b;}); child.stderr.on('data', b => {log += b;});
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {const exited = once(child, 'exit'); child.kill('SIGTERM'); await Promise.race([exited, delay(3000)]); if (child.exitCode === null && child.signalCode === null) {child.kill('SIGKILL'); await exited;}}
    await rm(base, {recursive: true, force: true});
  });
  let ready = false;
  for (let i = 0; i < 100; i++) {if (child.exitCode !== null) assert.fail('Server exited: ' + log); try {if ((await fetch(origin + '/api/health')).ok) {ready = true; break;}} catch {} await delay(25);}
  assert.equal(ready, true, log);
  const post = (route, payload) => fetch(origin + route, {method: 'POST', headers: {origin, 'content-type': 'application/json'}, body: JSON.stringify(payload)});
  assert.equal((await (await fetch(origin + '/api/agent-connection')).json()).connection.state, 'not_configured');
  const check = await (await post('/api/agent-connection/check', {host: 'codex', template: 'public', expectedVersion: 0, requestId: 'http-agent-check-001'})).json();
  assert.equal(check.connection.state, 'waiting');
  assert.equal((await post('/api/agent-verify', {verificationCode: check.verificationCode})).status, 403);
  function mcp(messages) {
    const r = spawnSync(process.execPath, [path.join(APP_ROOT, 'scripts/mcp-local.mjs')], {cwd: base, env, encoding: 'utf8', input: messages.map(p => JSON.stringify(p)).join('\n') + '\n', timeout: 10000});
    assert.equal(r.status, 0, r.stderr); return r.stdout.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  }
  const responses = mcp([
    {jsonrpc: '2.0', id: 0, method: 'server/discover', params: {_meta: {'io.modelcontextprotocol/protocolVersion': '2026-07-28'}}},
    {jsonrpc: '2.0', id: 1, method: 'initialize', params: {protocolVersion: '2025-03-26', capabilities: {}, clientInfo: {name: 'demo-test-host', version: '1'}}},
    {jsonrpc: '2.0', method: 'notifications/initialized'},
    {jsonrpc: '2.0', id: 2, method: 'tools/list'},
    {jsonrpc: '2.0', id: 3, method: 'tools/call', params: {name: 'get_agent_workflow', arguments: {section: 'overview'}}},
    {jsonrpc: '2.0', id: 4, method: 'tools/call', params: {name: 'get_agent_context', arguments: {verificationCode: check.verificationCode}}}
  ]);
  assert.equal(responses.length, 5);
  assert.equal(responses.find(p => p.id === 0).error.code, -32601);
  assert.equal(responses.find(p => p.id === 1).result.protocolVersion, '2025-03-26');
  assert.equal(typeof responses.find(p => p.id === 1).result.serverInfo.name, 'string');
  assert.ok(responses.find(p => p.id === 2).result.tools.some(t => t.name === 'get_agent_context'));
  assert.ok(JSON.parse(responses.find(p => p.id === 3).result.content[0].text).text.includes('career-hub-agent'));
  const context = JSON.parse(responses.find(p => p.id === 4).result.content[0].text);
  assert.equal(context.connectionId, check.connection.id); assert.equal(context.workspace.userDataDirectory, dataRoot); assert.equal(context.applicationCount, 0);
  let status = await (await fetch(origin + '/api/agent-connection')).json();
  assert.equal(status.connection.state, 'verified'); assert.equal(status.connection.transport, 'stdio'); assert.equal(status.connection.capabilities.mailbox.state, 'unknown');
  const capabilities = Object.fromEntries(['browser', 'uploads', 'mailbox'].map(key => [key, {state: 'unknown', tool: '', note: 'Synthetic test host has no external tools'}]));
  const report = mcp([{jsonrpc: '2.0', id: 5, method: 'tools/call', params: {name: 'report_agent_capabilities', arguments: {requestId: 'http-agent-report-001', expectedVersion: context.connectionVersion, connectionId: context.connectionId, verificationCode: check.verificationCode, capabilities}}}])[0];
  assert.equal(report.result.isError, undefined);
  status = await (await fetch(origin + '/api/agent-connection')).json(); assert.equal(status.connection.capabilities.mailbox.independentlyVerified, false);
  const cli = spawnSync(process.execPath, [path.join(APP_ROOT, 'scripts/agent-local.mjs'), 'agent-verify', '--code', check.verificationCode], {cwd: base, env, encoding: 'utf8', timeout: 10000});
  assert.equal(cli.status, 0, cli.stderr); assert.equal(JSON.parse(cli.stdout).connectionId, context.connectionId);
  const plain = spawnSync(process.execPath, [path.join(APP_ROOT, 'scripts/agent-local.mjs'), 'agent-context'], {cwd: base, env, encoding: 'utf8', timeout: 10000});
  assert.equal(plain.status, 0, plain.stderr); assert.equal(JSON.parse(plain.stdout).workspace.userDataDirectory, dataRoot);
  const archive = await fetch(origin + '/api/agent-template'); assert.equal(archive.headers.get('content-type'), 'application/zip');
  assert.deepEqual(await readFile(profileFile), profile);
  assert.equal((await (await fetch(origin + '/api/state')).json()).snapshot.applications.length, 0);
});
