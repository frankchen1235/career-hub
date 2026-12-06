import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, mkdir, writeFile, readFile, readdir, rm, access, cp} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {APP_ROOT, physicalPath} from '../local/runtime-paths.mjs';
import {initializeWorkspace} from '../scripts/init-workspace.mjs';
import {JsonStore} from '../local/json-store.mjs';
import {addResume} from '../local/operations.mjs';
import {submissionStatus} from '../local/submission-outbox.mjs';
import {manageService} from '../scripts/service-macos.mjs';

async function availablePort() {
  const reservation = http.createServer();
  try {reservation.listen(0, '127.0.0.1'); await once(reservation, 'listening'); const port = reservation.address().port; await new Promise(resolve => reservation.close(resolve)); return port;}
  catch (e) {reservation.close(); throw e;}
}

test('live HTTP serves program assets and external materials, and CLI/MCP share exactly one external workspace', {timeout: 20000}, async t => {
  let port;
  try {port = await availablePort();} catch (e) {if (['EPERM', 'EACCES'].includes(e.code) && process.env.CAREER_HUB_REQUIRE_LOOPBACK !== '1') {t.skip('This environment cannot bind a loopback listener.'); return;} throw e;}
  const base = physicalPath(await mkdtemp(path.join(os.tmpdir(), 'career-http-'))), dataRoot = path.join(base, 'user-data'), unrelatedCwd = path.join(base, 'unrelated-cwd');
  await mkdir(unrelatedCwd);
  const env = {...process.env, CAREER_HUB_DATA_DIR: dataRoot, PORT: String(port)}; delete env.CAREER_DESK_ROOT;
  let child;
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit'); child.kill('SIGTERM');
      await Promise.race([exited, delay(3000, undefined, {ref: false})]);
      if (child.exitCode === null && child.signalCode === null) {child.kill('SIGKILL'); await exited;}
    }
    await rm(base, {recursive: true, force: true});
  });
  const uninitialized = spawnSync(process.execPath, [path.join(APP_ROOT, 'app/local-server.mjs')], {cwd: unrelatedCwd, env, encoding: 'utf8', timeout: 10000});
  assert.equal(uninitialized.status, 1, uninitialized.stdout + uninitialized.stderr);
  assert.match(uninitialized.stderr, /not initialized/);
  await assert.rejects(access(dataRoot), {code: 'ENOENT'});
  await initializeWorkspace(dataRoot);
  const bytes = Buffer.from('%PDF-1.4\nLive synthetic fixture\n%%EOF');
  const store = new JsonStore(dataRoot);
  const resume = await addResume(store, {requestId: 'http-resume-upload-001', category: 'AI', name: 'Example.pdf', base64: bytes.toString('base64')});
  const origin = 'http://127.0.0.1:' + port;
  async function startServer(programRoot) {
    child = spawn(process.execPath, [path.join(programRoot, 'app/local-server.mjs')], {cwd: unrelatedCwd, env, stdio: ['ignore', 'pipe', 'pipe']});
    let log = ''; child.stdout.on('data', b => {log += b;}); child.stderr.on('data', b => {log += b;});
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null) assert.fail('Server exited: ' + log);
      try {const r = await fetch(origin + '/api/health'); if (r.ok) {const health = await r.json(); if (health.appDirectory === physicalPath(programRoot)) return health;}} catch {}
      await delay(25);
    }
    assert.fail('Server did not become ready: ' + log);
  }
  const health = await startServer(APP_ROOT);
  assert.equal(health.userDataDirectory, dataRoot);
  assert.equal(health.appDirectory, physicalPath(APP_ROOT));
  assert.equal(health.directory, path.join(dataRoot, 'data/2026-fall'));
  const html = await (await fetch(origin + '/')).text();
  assert.match(html, /<title>Career Hub<\/title>/);
  assert.deepEqual(Buffer.from(await (await fetch(origin + '/api/file?path=' + encodeURIComponent(resume.path))).arrayBuffer()), bytes);
  assert.equal((await fetch(origin + '/api/file?path=' + encodeURIComponent('resumes/../../package.json'))).status, 400);
  const initialSettings = await (await fetch(origin + '/api/settings')).json();
  assert.equal(initialSettings.activeCampaign, 'Job search');
  const {schemaVersion, _version, updatedAt, ...settingsFields} = initialSettings;
  const settingsSave = await fetch(origin + '/api/settings', {method: 'POST', headers: {origin, 'content-type': 'application/json'}, body: JSON.stringify({requestId: 'http-settings-update-001', expectedVersion: _version, settings: {...settingsFields, workspaceName: 'Demo HTTP workspace', campaigns: ['Job search', '2027 spring'], activeCampaign: '2027 spring', timeZone: 'Asia/Shanghai'}})});
  assert.equal(settingsSave.status, 200);
  await mkdir(path.join(dataRoot, 'work'));
  const request = {requestId: 'http-agent-submit-001', expectedVersion: 0, company: 'Example HTTP', role: 'AI Engineer', category: 'AI', url: 'https://example.test/jobs/http', appliedAt: '2026-12-05', confirmedSubmitted: true, campaign: 'Job search', submittedBy: 'agent', submissionState: 'submitted', resumeId: resume.id};
  await writeFile(path.join(dataRoot, 'work/request.json'), JSON.stringify(request));
  const cli = args => spawnSync(process.execPath, [path.join(APP_ROOT, 'scripts/agent-local.mjs'), ...args], {cwd: unrelatedCwd, env, encoding: 'utf8', timeout: 10000});
  const settingsRead = cli(['settings']);
  assert.equal(settingsRead.status, 0, settingsRead.stderr);
  assert.equal(JSON.parse(settingsRead.stdout).timeZone, 'Asia/Shanghai');
  const saved = cli(['save', '--input', 'work/request.json']);
  assert.equal(saved.status, 0, saved.stdout + saved.stderr);
  assert.equal(JSON.parse(saved.stdout).version, 1);
  assert.equal((await submissionStatus(dataRoot, request.requestId)).confirmedSaved, true);
  const read = cli(['workspace', '--output', 'work/nested/workspace.json']);
  assert.equal(read.status, 0, read.stdout + read.stderr);
  const workspace = JSON.parse(await readFile(path.join(dataRoot, 'work/nested/workspace.json'), 'utf8'));
  assert.equal(workspace.snapshot.applications.length, 1);
  assert.equal(workspace.snapshot.applications[0].sheet, 'Job search');
  assert.equal(workspace.settings.activeCampaign, '2027 spring');
  assert.equal(workspace.connections.userDataDirectory, dataRoot);
  const mcp = spawnSync(process.execPath, [path.join(APP_ROOT, 'scripts/mcp-local.mjs')], {cwd: unrelatedCwd, env, input: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name: 'get_application_workspace', arguments: {}}}) + '\n', encoding: 'utf8', timeout: 10000});
  assert.equal(mcp.status, 0, mcp.stdout + mcp.stderr);
  const rpc = JSON.parse(mcp.stdout);
  assert.ok(rpc.result?.content, mcp.stdout + mcp.stderr);
  assert.equal(JSON.parse(rpc.result.content[0].text).snapshot.applications.length, 1);
  const settingsMcp = spawnSync(process.execPath, [path.join(APP_ROOT, 'scripts/mcp-local.mjs')], {cwd: unrelatedCwd, env, input: JSON.stringify({jsonrpc: '2.0', id: 2, method: 'tools/call', params: {name: 'get_workspace_settings', arguments: {}}}) + '\n', encoding: 'utf8', timeout: 10000});
  assert.equal(settingsMcp.status, 0, settingsMcp.stderr);
  assert.equal(JSON.parse(JSON.parse(settingsMcp.stdout).result.content[0].text).activeCampaign, '2027 spring');
  const bad = await fetch(origin + '/api/applications/save', {method: 'POST', headers: {origin, 'content-type': 'application/json', 'x-career-hub-data-directory': encodeURIComponent(path.join(base, 'wrong'))}, body: JSON.stringify({...request, requestId: 'http-wrong-root-001'})});
  assert.equal(bad.status, 409);
  const otherRoot = path.join(base, 'other-data');
  const refused = spawnSync(process.execPath, [path.join(APP_ROOT, 'scripts/agent-local.mjs'), 'save', '--input', path.join(dataRoot, 'work/request.json')], {cwd: unrelatedCwd, env: {...env, CAREER_HUB_DATA_DIR: otherRoot}, encoding: 'utf8', timeout: 10000});
  assert.equal(refused.status, 2, refused.stdout + refused.stderr);
  assert.equal(JSON.parse(refused.stdout).confirmedSaved, false);
  assert.equal((await submissionStatus(otherRoot, request.requestId)).state, 'pending');
  assert.equal((await store.read()).applications.applications.length, 1);
  assert.deepEqual(await readdir(unrelatedCwd), []);
  await assert.rejects(access(path.join(dataRoot, 'dist')), {code: 'ENOENT'});

  // Replacing the program directory must retain all data and exact PDF references.
  const stopped = once(child, 'exit'); child.kill('SIGTERM'); await stopped;
  const installedCopy = path.join(base, 'replacement-program');
  for (const name of ['app', 'local', 'shared', 'server', 'scripts', 'examples', 'dist', 'package.json']) await cp(path.join(APP_ROOT, name), path.join(installedCopy, name), {recursive: true});
  const replacementHealth = await startServer(installedCopy);
  assert.equal(replacementHealth.userDataDirectory, dataRoot);
  const replacementRead = spawnSync(process.execPath, [path.join(installedCopy, 'scripts/agent-local.mjs'), 'workspace'], {cwd: unrelatedCwd, env, encoding: 'utf8', timeout: 10000});
  assert.equal(replacementRead.status, 0, replacementRead.stdout + replacementRead.stderr);
  const retained = JSON.parse(replacementRead.stdout);
  assert.equal(retained.snapshot.applications[0].id, workspace.snapshot.applications[0].id);
  assert.equal(retained.snapshot.applications[0]._version, 1);
  assert.equal(retained.resumes[0].id, resume.id);
  assert.equal(retained.settings.timeZone, 'Asia/Shanghai');
  assert.equal(retained.settings.workspaceName, 'Demo HTTP workspace');
  assert.deepEqual(Buffer.from(await (await fetch(origin + '/api/file?path=' + encodeURIComponent(resume.path))).arrayBuffer()), bytes);
  assert.equal((await submissionStatus(dataRoot, request.requestId)).confirmedSaved, true);
  await assert.rejects(access(path.join(installedCopy, 'data')), {code: 'ENOENT'});
  await assert.rejects(access(path.join(installedCopy, '.local')), {code: 'ENOENT'});
});

test('service preview writes only into the chosen user-data working directory and does not install a service', async t => {
  const base = physicalPath(await mkdtemp(path.join(os.tmpdir(), 'career-service-preview-'))), dataRoot = path.join(base, 'data-root');
  t.after(() => rm(base, {recursive: true, force: true}));
  await manageService('preview', {root: APP_ROOT, dataRoot, userHome: base});
  const preview = await readFile(path.join(dataRoot, 'work/career-hub-service.plist'), 'utf8');
  assert.ok(preview.includes('CAREER_HUB_DATA_DIR'));
  assert.ok(preview.includes(dataRoot));
  await assert.rejects(access(path.join(base, 'Library/LaunchAgents')), {code: 'ENOENT'});
  await assert.rejects(manageService('preview', {root: APP_ROOT, dataRoot, userHome: base, previewPath: path.join(APP_ROOT, 'work/unsafe.plist')}), /user data/);
});
