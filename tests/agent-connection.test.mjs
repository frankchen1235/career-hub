import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, readdir, rm, symlink, cp} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {initializeWorkspace} from '../scripts/init-workspace.mjs';
import {setupAgent} from '../scripts/setup-agent.mjs';
import {installAgentTemplate} from '../scripts/install-agent-template.mjs';
import {JsonStore} from '../local/json-store.mjs';
import {addResume} from '../local/operations.mjs';
import {APP_ROOT, physicalPath} from '../local/runtime-paths.mjs';
import {agentConnectionStatus, connectionPlan, beginAgentCheck, getAgentContext, reportAgentCapabilities} from '../local/agent-connection.mjs';
import {TEMPLATE_FILES, templateFiles, templateArchive, workflowSection} from '../local/agent-template.mjs';
import {localApi} from '../local/router.mjs';

const origin = 'http://127.0.0.1:5174';
const headers = {origin, 'content-type': 'application/json', 'oai-authenticated-user-id': 'local-owner', 'oai-authenticated-user-email': 'owner@example.test'};
async function fixture(t, demo = false) {
  const base = physicalPath(await mkdtemp(path.join(os.tmpdir(), 'career-agent-connect-'))), dataRoot = path.join(base, 'private data');
  t.after(() => rm(base, {recursive: true, force: true}));
  await initializeWorkspace(dataRoot, {demo}); await setupAgent({dataRoot});
  return {base, dataRoot, store: new JsonStore(dataRoot), runtime: {appRoot: APP_ROOT, origin, now: Date.parse('2026-12-06T12:00:00Z')}};
}
const create = (store, expectedVersion = 0, requestId = 'agent-connect-check-001', runtime = {}) => beginAgentCheck(store, {host: 'codex', template: 'public', expectedVersion, requestId}, runtime);
const reports = {browser: {state: 'available', tool: 'demo_browser', note: 'Listed by the current host'}, uploads: {state: 'unknown', tool: '', note: 'Not checked'}, mailbox: {state: 'unavailable', tool: '', note: 'No mailbox tool in this host'}};

test('setup readiness and configuration generation never imply an agent connection or modify application/profile bytes', async t => {
  const f = await fixture(t), files = [path.join(f.store.dataDir, 'applications.json'), path.join(f.dataRoot, 'agent/application-profile.json'), path.join(f.dataRoot, 'agent/preferences.json')];
  const before = await Promise.all(files.map(file => readFile(file)));
  const state = await agentConnectionStatus(f.store, f.runtime);
  assert.equal(state.connection.state, 'not_configured');
  assert.ok(state.readiness.some(r => r.id === 'service' && r.state === 'ready'));
  assert.ok(state.readiness.some(r => r.id === 'resumes' && r.state === 'optional'));
  assert.equal(state.connection.capabilities.mailbox.state, 'unknown');
  const plan = await connectionPlan(f.store, {host: 'codex', template: 'public'}, f.runtime);
  assert.equal(plan.config.env.CAREER_HUB_DATA_DIR, f.dataRoot);
  assert.equal(plan.config.env.PORT, '5174');
  assert.ok(path.isAbsolute(plan.config.command)); assert.ok(path.isAbsolute(plan.config.args[0]));
  assert.ok(plan.installCommand.includes('install-agent-template.mjs'));
  assert.ok(plan.codexCommand.includes('mcp')); assert.ok(plan.toml.includes('[mcp_servers.'));
  assert.equal(JSON.parse(plan.json).mcpServers[plan.serverName].command, process.execPath);
  assert.ok(!plan.json.includes('OPENAI_API_KEY'));
  assert.deepEqual(await Promise.all(files.map(file => readFile(file))), before);
  assert.equal((await agentConnectionStatus(f.store, f.runtime)).connection.state, 'not_configured');
  await assert.rejects(connectionPlan(f.store, {host: 'cloud', template: 'public'}, f.runtime), /Cloud-only/);
});

test('generated commands quote paths and punctuation as literal arguments on POSIX and PowerShell', async t => {
  const f = await fixture(t), project = path.join(f.base, "my project's `name` $(false)"); await mkdir(project);
  const plan = await connectionPlan(f.store, {host: 'codex', template: 'public', projectDirectory: project}, f.runtime);
  const fakeBin = path.join(f.base, 'capture-bin'); await mkdir(fakeBin);
  const capture = path.join(f.base, 'arguments.json');
  await writeFile(path.join(fakeBin, 'codex'), '#!' + process.execPath + '\nrequire("node:fs").writeFileSync(process.env.CAPTURE,JSON.stringify(process.argv.slice(2)));\n', {mode: 0o700});
  const r = spawnSync('/bin/sh', ['-c', plan.codexCommand], {env: {...process.env, PATH: fakeBin + path.delimiter + process.env.PATH, CAPTURE: capture}, encoding: 'utf8'});
  assert.equal(r.status, 0, r.stderr);
  const args = JSON.parse(await readFile(capture));
  assert.deepEqual(args.slice(0, 3), ['mcp', 'add', plan.serverName]);
  assert.ok(args.includes('CAREER_HUB_DATA_DIR=' + f.dataRoot));
  const install = spawnSync('/bin/sh', ['-c', plan.installCommand], {encoding: 'utf8'});
  assert.equal(install.status, 0, install.stderr);
  assert.equal(JSON.parse(install.stdout).directory, path.join(project, '.agents/skills/career-hub-agent'));
  const windows = await connectionPlan(f.store, {host: 'codex', template: 'public', projectDirectory: project}, {...f.runtime, platform: 'win32'});
  assert.ok(windows.codexCommand.startsWith("& 'codex'")); assert.ok(windows.installCommand.includes("project''s"));
});

test('verification requires the current unexpired challenge and an adapter readback; workspace records and PDFs are preserved', async t => {
  const f = await fixture(t, true), pdf = Buffer.from('%PDF-1.4\nSynthetic verification resume\n%%EOF');
  const resume = await addResume(f.store, {requestId: 'agent-connection-resume-001', category: 'AI', name: 'Demo.pdf', base64: pdf.toString('base64')});
  const before = await f.store.read(), profile = await readFile(path.join(f.dataRoot, 'agent/application-profile.json'));
  const check = await create(f.store, 0, 'agent-connect-check-001', f.runtime);
  assert.equal(check.connection.state, 'waiting'); assert.match(check.verificationCode, /^[a-f0-9]{48}$/);
  assert.ok(check.prompt.includes('get_agent_context')); assert.ok(!('codeHash' in check.connection));
  assert.equal((await create(f.store, 0, 'agent-connect-check-001', f.runtime)).verificationCode, check.verificationCode);
  await assert.rejects(getAgentContext(f.store, {verificationCode: check.verificationCode}, f.runtime), /webpage health check/);
  await assert.rejects(getAgentContext(f.store, {verificationCode: 'a'.repeat(48)}, {...f.runtime, transport: 'stdio'}), /does not match/);
  const context = await getAgentContext(f.store, {verificationCode: check.verificationCode}, {...f.runtime, transport: 'stdio'});
  assert.equal(context.connectionId, check.connection.id); assert.equal(context.resumes[0].id, resume.id);
  assert.equal(context.workflow.installationVerified, false); assert.equal(context.profile.candidate.fullName, null);
  assert.equal((await agentConnectionStatus(f.store, f.runtime)).connection.state, 'verified');
  const duplicate = await getAgentContext(f.store, {verificationCode: check.verificationCode}, {...f.runtime, transport: 'stdio'});
  assert.equal(duplicate.verifiedAt, context.verifiedAt);
  const after = await f.store.read();
  assert.deepEqual(after.applications.applications, before.applications.applications); assert.deepEqual(after.resumes, before.resumes); assert.deepEqual(after.sessions, before.sessions);
  assert.deepEqual(await readFile(path.join(f.dataRoot, resume.path)), pdf); assert.deepEqual(await readFile(path.join(f.dataRoot, 'agent/application-profile.json')), profile);
  assert.equal(after.events.filter(e => e.type === 'agent_connection_verified').length, 1);
});

test('expired and replaced challenges, stale versions and changed runtime identities cannot turn old receipts green', async t => {
  const f = await fixture(t), check = await create(f.store, 0, 'agent-connect-old-001', f.runtime);
  const expired = {...f.runtime, now: f.runtime.now + 11 * 60000, transport: 'stdio'};
  assert.equal((await agentConnectionStatus(f.store, expired)).connection.state, 'expired');
  await assert.rejects(getAgentContext(f.store, {verificationCode: check.verificationCode}, expired), {status: 410});
  await assert.rejects(create(f.store, 0, 'agent-connect-stale-001', f.runtime), /another tab/);
  const verified = await getAgentContext(f.store, {verificationCode: check.verificationCode}, {...f.runtime, transport: 'cli'});
  const second = await create(f.store, verified.connectionVersion, 'agent-connect-new-001', f.runtime);
  await assert.rejects(getAgentContext(f.store, {verificationCode: check.verificationCode}, {...f.runtime, transport: 'cli'}), /does not match/);
  await assert.rejects(create(f.store, 0, 'agent-connect-old-001', f.runtime), /newer connection check/);
  assert.equal((await agentConnectionStatus(f.store, f.runtime)).connection.id, second.connection.id);
  const moved = {...f.runtime, origin: 'http://127.0.0.1:5199'};
  assert.equal((await agentConnectionStatus(f.store, moved)).connection.state, 'stale');
  await assert.rejects(getAgentContext(f.store, {verificationCode: second.verificationCode}, {...moved, transport: 'stdio'}), /another program/);
});

test('capabilities remain explicitly agent-reported and cannot be saved before verification or reused for a newer connection', async t => {
  const f = await fixture(t), check = await create(f.store, 0, 'agent-connect-cap-001', f.runtime);
  const payload = {requestId: 'agent-capabilities-001', connectionId: check.connection.id, expectedVersion: check.connection.version, verificationCode: check.verificationCode, capabilities: reports};
  await assert.rejects(reportAgentCapabilities(f.store, payload, {...f.runtime, transport: 'stdio'}), /Complete the current/);
  const context = await getAgentContext(f.store, {verificationCode: check.verificationCode}, {...f.runtime, transport: 'stdio'});
  payload.expectedVersion = context.connectionVersion;
  await assert.rejects(reportAgentCapabilities(f.store, payload, f.runtime), /local agent adapter/);
  const saved = await reportAgentCapabilities(f.store, payload, {...f.runtime, transport: 'stdio'});
  assert.equal(saved.capabilities.browser.state, 'available'); assert.equal(saved.capabilities.browser.independentlyVerified, false);
  assert.equal(saved.capabilities.browser.source, 'agent_reported');
  assert.equal((await reportAgentCapabilities(f.store, payload, {...f.runtime, transport: 'stdio'})).duplicate, true);
  const current = await agentConnectionStatus(f.store, f.runtime);
  assert.equal(current.connection.capabilities.mailbox.state, 'unavailable');
  await create(f.store, current.connection.version, 'agent-connect-reset-001', f.runtime);
  await assert.rejects(reportAgentCapabilities(f.store, payload, {...f.runtime, transport: 'stdio'}), /does not match/);
  assert.equal((await agentConnectionStatus(f.store, f.runtime)).connection.capabilities.browser.state, 'unknown');
});

test('public template download is a valid ZIP with exactly the allowlisted files, and reference access cannot traverse paths', async t => {
  const f = await fixture(t), archive = path.join(f.base, 'template.zip'); await writeFile(archive, await templateArchive());
  const py = spawnSync('python3', ['-c', 'import zipfile,json,sys; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(json.dumps(z.namelist()))', archive], {encoding: 'utf8'});
  assert.equal(py.status, 0, py.stderr); assert.deepEqual(JSON.parse(py.stdout), TEMPLATE_FILES.map(n => 'career-hub-agent/' + n));
  const template = await templateFiles();
  assert.equal((await workflowSection('overview')).text, template.entries[0].bytes.toString('utf8'));
  assert.ok((await workflowSection('tracking')).text.includes('Local tracking'));
  await assert.rejects(workflowSection('../agent/application-profile.json'), {status: 400});
});

test('template installation is project-scoped and repeatable, preserving other skills and refusing customized or linked destinations', async t => {
  const f = await fixture(t), project = path.join(f.base, 'agent project'); await mkdir(project);
  const profileBefore = await readFile(path.join(f.dataRoot, 'agent/application-profile.json'));
  const first = await installAgentTemplate({projectDirectory: project}); assert.equal(first.unchanged, false);
  assert.equal((await installAgentTemplate({projectDirectory: project})).unchanged, true);
  const other = path.join(project, '.agents/skills/another-skill'); await mkdir(other); await writeFile(path.join(other, 'keep.txt'), 'Keep this');
  const main = path.join(first.directory, 'SKILL.md'); await writeFile(main, 'Customized user skill');
  await assert.rejects(installAgentTemplate({projectDirectory: project}), /customized template/);
  assert.equal(await readFile(main, 'utf8'), 'Customized user skill'); assert.equal(await readFile(path.join(other, 'keep.txt'), 'utf8'), 'Keep this');
  const linked = path.join(f.base, 'linked-project'); await symlink(project, linked);
  await assert.rejects(installAgentTemplate({projectDirectory: linked}), /symbolic links/);
  assert.equal((await readdir(path.join(project, '.agents/skills'))).some(n => n.startsWith('.career-hub-install-')), false);
  assert.deepEqual(await readFile(path.join(f.dataRoot, 'agent/application-profile.json')), profileBefore);
});

test('API and MCP expose context and public workflow, reject unauthenticated or cross-origin setup and never let a webpage self-verify', async t => {
  const f = await fixture(t), env = {DB: f.store, AGENT_RUNTIME: f.runtime};
  const call = (route, body, h = headers) => localApi(new Request(origin + route, {method: body === undefined ? 'GET' : 'POST', headers: h, ...(body === undefined ? {} : {body: JSON.stringify(body)})}), env);
  assert.equal((await call('/api/agent-connection', undefined, {})).status, 401);
  assert.equal((await call('/api/agent-connection/check', {}, {...headers, origin: 'https://other.example.test'})).status, 403);
  const check = await (await call('/api/agent-connection/check', {host: 'mcp', template: 'public', expectedVersion: 0, requestId: 'api-agent-check-001'})).json();
  assert.equal((await call('/api/agent-verify', {verificationCode: check.verificationCode})).status, 403);
  assert.equal((await call('/mcp', {jsonrpc: '2.0', id: 1, method: 'tools/list'}, {})).status, 401);
  const list = await (await call('/mcp', {jsonrpc: '2.0', id: 1, method: 'tools/list'})).json();
  for (const name of ['get_agent_context', 'get_agent_workflow', 'report_agent_capabilities']) assert.ok(list.result.tools.some(t => t.name === name));
  const invocation = {jsonrpc: '2.0', id: 2, method: 'tools/call', params: {name: 'get_agent_context', arguments: {verificationCode: check.verificationCode}}};
  assert.equal((await (await call('/mcp', invocation)).json()).result.isError, true);
  const rpc = await (await call('/mcp', invocation, {...headers, 'x-career-hub-agent-transport': 'stdio'})).json();
  assert.equal(rpc.result.isError, undefined); assert.equal(JSON.parse(rpc.result.content[0].text).connectionId, check.connection.id);
  const file = await call('/api/agent-template'); assert.equal(file.headers.get('content-type'), 'application/zip'); assert.equal(Buffer.from(await file.arrayBuffer()).readUInt32LE(), 0x04034b50);
});
