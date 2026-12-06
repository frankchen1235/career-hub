import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readdir, unlink, writeFile, stat} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {realpathSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {JsonStore} from '../local/json-store.mjs';
import {localApi} from '../local/router.mjs';
import {enqueueSubmission, submissionStatus, createSubmissionConsumer} from '../local/submission-outbox.mjs';
import {launchAgentDefinition, launchAgentXML} from '../scripts/service-macos.mjs';

const request = (id = 'confirmed-agent-fixture-1') => ({requestId: id, expectedVersion: 0, company: 'Example', role: 'AI Engineer', category: 'AI', url: 'https://example.com/jobs/1', appliedAt: '2026-12-04', resumeId: 'resume-fixture', confirmedSubmitted: true, submittedBy: 'agent', submissionState: 'submitted'});
async function setup(applications = []) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'career-outbox-'));
  const store = new JsonStore(root);
  await store.initialize({snapshot: {applications, source: {name: 'Test'}}, resumes: [{id: 'resume-fixture', category: 'AI'}]});
  let calls = 0;
  const headers = {origin: 'http://127.0.0.1:5174', 'content-type': 'application/json', 'oai-authenticated-user-id': 'local-owner', 'oai-authenticated-user-email': 'owner@example.test'};
  const save = async p => {
    calls++;
    const r = await localApi(new Request('http://127.0.0.1:5174/api/applications/save', {method: 'POST', headers, body: JSON.stringify(p)}), {DB: store});
    const result = await r.json();
    if (!r.ok) throw Object.assign(Error(result.error), {status: r.status});
    return result;
  };
  const readApplication = async id => {
    const r = await localApi(new Request('http://127.0.0.1:5174/api/state', {headers}), {DB: store});
    return (await r.json()).snapshot.applications.find(a => a.id === id);
  };
  return {root, store, save, readApplication, calls: () => calls};
}

test('queued confirmation survives a consumer restart, writes through the real local API, and reads back exact resume/version', async () => {
  const f = await setup();
  await enqueueSubmission(f.root, request());
  assert.equal((await f.store.read()).applications.applications.length, 0);
  assert.equal((await submissionStatus(f.root, request().requestId)).confirmedSaved, false);
  const consumer = createSubmissionConsumer(f);
  await Promise.all([consumer.drain(), consumer.drain()]);
  const receipt = await submissionStatus(f.root, request().requestId);
  assert.equal(receipt.state, 'verified');
  assert.equal(receipt.version, 1);
  assert.equal(receipt.resumeId, 'resume-fixture');
  assert.equal(f.calls(), 1);
  await createSubmissionConsumer(f).drain();
  assert.equal(f.calls(), 1);
  assert.equal((await f.store.read()).applications.applications.length, 1);
});
test('concurrent identical publishers keep one immutable request; changed input needs a new ID', async () => {
  const f = await setup();
  const copies = await Promise.all([enqueueSubmission(f.root, request()), enqueueSubmission(f.root, request())]);
  assert.equal(copies[0].path, copies[1].path);
  assert.equal((await readdir(path.dirname(copies[0].path))).filter(x => x.endsWith('.request.json')).length, 1);
  assert.equal((await stat(copies[0].path)).mode & 0o777, 0o600);
  await assert.rejects(enqueueSubmission(f.root, {...request(), resumeId: 'changed'}), /different queued payload/);
  await assert.rejects(enqueueSubmission(f.root, {...request(), confirmedSubmitted: false}), /confirmed agent submission/);
});
test('lost acknowledgement after a real commit retries idempotently without duplicating the application', async () => {
  const f = await setup();
  const queued = await enqueueSubmission(f.root, request());
  await createSubmissionConsumer({...f, readApplication: async () => {throw Error('Temporary read interruption');}}).drain();
  assert.equal((await submissionStatus(f.root, request().requestId)).state, 'pending');
  assert.equal((await f.store.read()).applications.applications.length, 1);
  // Simulate process loss before the outbox receipt was durably acknowledged.
  await unlink(queued.path.replace('.request.json', '.receipt.json'));
  await createSubmissionConsumer(f).drain();
  assert.equal((await submissionStatus(f.root, request().requestId)).state, 'verified');
  const records = (await f.store.read()).applications.applications;
  assert.equal(records.length, 1);
  assert.equal(records[0]._version, 1);
});
test('stale versions stay in review, preserve existing data, and are not silently retried', async () => {
  const app = {id: 'app-manual', company: 'Example', role: 'AI Engineer', label: 'Example — AI Engineer', sheet: '2026 fall', rawStatus: 'needs_manual_submission', submissionState: 'needs_manual', url: request().url, _version: 2};
  const f = await setup([app]);
  await enqueueSubmission(f.root, {...request(), applicationId: app.id, expectedVersion: 1});
  await createSubmissionConsumer(f).drain();
  assert.equal((await submissionStatus(f.root, request().requestId)).state, 'needs_review');
  await createSubmissionConsumer(f).drain();
  assert.equal(f.calls(), 1);
  assert.equal((await f.store.read()).applications.applications[0].submissionState, 'needs_manual');
});
test('wrong resume in readback never produces a verified receipt', async () => {
  const f = await setup();
  await enqueueSubmission(f.root, request());
  await createSubmissionConsumer({...f, readApplication: async id => ({...await f.readApplication(id), resumeId: 'wrong'})}).drain();
  const status = await submissionStatus(f.root, request().requestId);
  assert.equal(status.state, 'needs_review');
  assert.equal(status.confirmedSaved, false);
  assert.deepEqual({...await submissionStatus(f.root), lastSyncedAt: null}, {pending: 0, review: 1, verified: 0, lastSyncedAt: null});
});
test('a confirmed submission upgrades the original manual record with the same ID', async () => {
  const app = {id: 'app-manual', company: 'Example', role: 'AI Engineer', label: 'Example — AI Engineer', sheet: '2026 fall', rawStatus: 'needs_manual_submission', submissionState: 'needs_manual', url: request().url, _version: 1};
  const f = await setup([app]);
  await enqueueSubmission(f.root, {...request(), applicationId: app.id, expectedVersion: 1});
  await createSubmissionConsumer(f).drain();
  const receipt = await submissionStatus(f.root, request().requestId);
  assert.equal(receipt.applicationId, app.id);
  assert.equal(receipt.version, 2);
  assert.equal(receipt.state, 'verified');
  assert.equal((await f.store.read()).applications.applications.length, 1);
});
test('different request IDs cannot create a second application for the same role', async () => {
  const f = await setup();
  await enqueueSubmission(f.root, request('confirmed-first-request'));
  await enqueueSubmission(f.root, request('confirmed-second-request'));
  await createSubmissionConsumer(f).drain();
  assert.equal((await f.store.read()).applications.applications.length, 1);
  const summary = await submissionStatus(f.root);
  assert.equal(summary.verified, 1);
  assert.equal(summary.review, 1);
});
test('launch agent uses absolute non-shell arguments, restarts at login, and includes no secrets', () => {
  const definition = launchAgentDefinition({root: '/tmp/Career & Hub', nodePath: '/usr/local/bin/node', userHome: '/Users/example'});
  assert.deepEqual(definition.ProgramArguments, ['/usr/local/bin/node', path.join(realpathSync('/tmp'), 'Career & Hub/app/local-server.mjs')]);
  assert.equal(definition.RunAtLoad, true);
  assert.equal(definition.KeepAlive, true);
  assert.equal(definition.EnvironmentVariables.CAREER_HUB_SERVICE, 'launchd');
  assert.ok(!Object.hasOwn(definition.EnvironmentVariables, 'OPENAI_API_KEY'));
  assert.match(launchAgentXML(definition), /Career &amp; Hub/);
  assert.throws(() => launchAgentDefinition({root: 'relative', nodePath: '/node', userHome: '/user'}), /Absolute paths/);
});
test('CLI and MCP retain confirmed submissions when localhost is unavailable and do not claim a save', async () => {
  for (const adapter of ['agent-local', 'mcp-local']) {
    const f = await setup();
    const preload = path.join(f.root, 'offline.mjs');
    await writeFile(preload, 'globalThis.fetch = async () => {throw new Error("Simulated offline transport");};');
    const input = path.join(f.root, 'request.json');
    await writeFile(input, JSON.stringify(request()));
    const program = fileURLToPath(new URL('../scripts/' + adapter + '.mjs', import.meta.url));
    const result = spawnSync(process.execPath, ['--import', preload, program, ...(adapter === 'agent-local' ? ['save', '--input', input] : [])], {
      encoding: 'utf8', timeout: 10000, env: {...process.env, CAREER_HUB_DATA_DIR: f.root},
      input: adapter === 'mcp-local' ? JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name: 'save_application', arguments: request()}}) + '\n' : undefined,
    });
    if (adapter === 'agent-local') {
      assert.equal(result.status, 2, result.stderr);
      assert.equal(JSON.parse(result.stdout).confirmedSaved, false);
    } else assert.match(JSON.parse(result.stdout).error.message, /queued.*not yet verified/);
    assert.equal((await submissionStatus(f.root, request().requestId)).state, 'pending');
    assert.equal((await f.store.read()).applications.applications.length, 0);
  }
});
