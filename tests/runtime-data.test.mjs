import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, readdir, symlink, rm, stat} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {physicalPath, agentFilePath, defaultDataRoot, resolveRuntimePaths, runtimeRequest, assertRuntimeIdentity} from '../local/runtime-paths.mjs';
import {acquireRuntimeLease} from '../local/runtime-lease.mjs';
import {initializeWorkspace} from '../scripts/init-workspace.mjs';
import {migrateWorkspace} from '../scripts/migrate-data.mjs';
import {JsonStore} from '../local/json-store.mjs';
import {addResume, saveApplication, saveAttachment, exportWorkspace} from '../local/operations.mjs';
import {enqueueSubmission, submissionStatus, createSubmissionConsumer} from '../local/submission-outbox.mjs';
import {localApi} from '../local/router.mjs';
import {launchAgentDefinition} from '../scripts/service-macos.mjs';

async function fixture(t) {
  const base = physicalPath(await mkdtemp(path.join(os.tmpdir(), 'career-separated-')));
  t.after(() => rm(base, {recursive: true, force: true}));
  const appRoot = path.join(base, 'program'), dataRoot = path.join(base, 'user-data');
  await mkdir(appRoot);
  return {base, appRoot, dataRoot};
}

test('platform defaults and explicit overrides resolve data independently of program location', async t => {
  const f = await fixture(t), home = path.join(f.base, 'home');
  assert.equal(defaultDataRoot({platform: 'darwin', home, env: {}}), path.join(home, 'Library/Application Support/CareerHubPublic'));
  assert.equal(defaultDataRoot({platform: 'linux', home, env: {}}), path.join(home, '.local/share/career-hub-public'));
  assert.equal(defaultDataRoot({platform: 'linux', home, env: {XDG_DATA_HOME: path.join(f.base, 'xdg')}}), path.join(f.base, 'xdg/career-hub-public'));
  assert.equal(defaultDataRoot({platform: 'win32', home, env: {APPDATA: path.join(f.base, 'roaming')}}), path.join(f.base, 'roaming/CareerHubPublic'));
  const a = resolveRuntimePaths({appRoot: f.appRoot, home, platform: 'darwin', env: {}});
  const moved = path.join(f.base, 'new-program'); await mkdir(moved);
  assert.equal(resolveRuntimePaths({appRoot: moved, home, platform: 'darwin', env: {}}).dataRoot, a.dataRoot);
  assert.equal(agentFilePath(a, 'work/request.json'), path.join(a.dataRoot, 'work/request.json'));
  assert.throws(() => agentFilePath(a, '../escape.json'), /inside the user data directory/);
  assert.throws(() => agentFilePath(a, path.join(f.appRoot, 'output.json'), {output: true}), /inside the user data directory/);
  assert.equal(agentFilePath(a, path.join(f.appRoot, 'handoff.json')), path.join(f.appRoot, 'handoff.json'));
  assert.equal(resolveRuntimePaths({appRoot: f.appRoot, env: {CAREER_HUB_DATA_DIR: f.dataRoot}}).dataRoot, f.dataRoot);
  assert.throws(() => resolveRuntimePaths({appRoot: f.appRoot, dataRoot: 'relative', env: {}}), /absolute/);
  for (const dataRoot of [f.appRoot, path.join(f.appRoot, 'user-data'), f.base]) assert.throws(() => resolveRuntimePaths({appRoot: f.appRoot, dataRoot, env: {}}), /separate/);
  assert.throws(() => resolveRuntimePaths({appRoot: f.appRoot, env: {CAREER_DESK_ROOT: f.base}}), /no longer supported/);
  await symlink(f.appRoot, path.join(f.base, 'alias'));
  assert.throws(() => resolveRuntimePaths({appRoot: f.appRoot, dataRoot: path.join(f.base, 'alias/data'), env: {}}), /separate/);
});

test('records, immutable PDFs, attachments, exports, backups and queue all stay outside the program', async t => {
  const f = await fixture(t);
  await initializeWorkspace(f.dataRoot);
  const store = new JsonStore(f.dataRoot), bytes = Buffer.from('%PDF-1.4\nSynthetic resume\n%%EOF');
  const resume = await addResume(store, {requestId: 'separate-resume-001', category: 'AI', name: 'Example.pdf', base64: bytes.toString('base64')});
  const request = {requestId: 'separate-submit-001', expectedVersion: 0, confirmedSubmitted: true, campaign: 'Job search', submittedBy: 'agent', submissionState: 'submitted', company: 'Example', role: 'AI Engineer', category: 'AI', appliedAt: '2026-12-05', url: 'https://example.test/jobs/1', resumeId: resume.id};
  await enqueueSubmission(f.dataRoot, request);
  const headers = {origin: 'http://127.0.0.1:5174', 'content-type': 'application/json', 'oai-authenticated-user-id': 'local-owner', 'oai-authenticated-user-email': 'owner@example.test'};
  await createSubmissionConsumer({root: f.dataRoot, save: async p => {
    const r = await localApi(new Request('http://127.0.0.1:5174/api/applications/save', {method: 'POST', headers, body: JSON.stringify(p)}), {DB: store});
    assert.ok(r.ok); return r.json();
  }, readApplication: async id => (await store.read()).applications.applications.find(a => a.id === id)}).drain();
  const receipt = await submissionStatus(f.dataRoot, request.requestId);
  assert.equal(receipt.state, 'verified');
  const attachment = await saveAttachment(store, {requestId: 'separate-attach-001', applicationId: receipt.applicationId, expectedVersion: receipt.version, name: 'JD.txt', base64: Buffer.from('Fictional JD').toString('base64')});
  const exported = await exportWorkspace(store, {requestId: 'separate-export-001', format: 'json'});
  assert.deepEqual(await readFile(path.join(f.dataRoot, resume.path)), bytes);
  assert.equal(await readFile(path.join(f.dataRoot, attachment.file.path), 'utf8'), 'Fictional JD');
  assert.equal(JSON.parse(await readFile(path.join(f.dataRoot, exported.path), 'utf8')).snapshot.applications.length, 1);
  assert.ok((await readdir(path.join(f.dataRoot, 'backups'))).length);
  assert.deepEqual(await readdir(f.appRoot), []);
  assert.equal((await stat(f.dataRoot)).mode & 0o777, 0o700);
});

test('agent requests verify server identity before sending data, and bind the subsequent request to the same data root', async t => {
  const f = await fixture(t), paths = resolveRuntimePaths({...f, env: {}}), sent = [];
  const identity = {ok: true, appDirectory: paths.appRoot, userDataDirectory: paths.dataRoot, directory: paths.recordsDirectory};
  let mismatch = true;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    sent.push({url, options});
    return new Response(JSON.stringify(url.endsWith('/api/health') ? {...identity, userDataDirectory: mismatch ? path.join(f.base, 'other') : paths.dataRoot} : {ok: true}), {headers: {'content-type': 'application/json'}});
  });
  await assert.rejects(runtimeRequest(paths, 'http://127.0.0.1:5174', '/api/applications/save', {method: 'POST', body: 'private payload'}), /different program or user data/);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].options.body, undefined);
  assert.throws(() => assertRuntimeIdentity({...identity, appDirectory: path.join(f.base, 'old-app')}, paths), /different program/);
  mismatch = false;
  await runtimeRequest(paths, 'http://127.0.0.1:5174', '/api/applications/save', {method: 'POST', body: 'private payload'});
  assert.equal(sent.at(-1).options.headers.get('x-career-hub-data-directory'), encodeURIComponent(paths.dataRoot));
});

test('migration preserves IDs, versions, history, all material bytes and pending submissions without copying program files', async t => {
  const f = await fixture(t);
  await initializeWorkspace(f.appRoot);
  const store = new JsonStore(f.appRoot), bytes = Buffer.from('%PDF-1.4\nMigration fixture\n%%EOF');
  const resume = await addResume(store, {requestId: 'migrate-resume-001', category: 'SDE', name: 'Fixture.pdf', base64: bytes.toString('base64')});
  const saved = await saveApplication(store, {requestId: 'migrate-manual-001', expectedVersion: 0, company: 'Example', role: 'Software Engineer', category: 'SDE', url: 'https://example.test/jobs/1', submissionState: 'needs_manual', campaign: 'Job search', submittedBy: 'agent', failureReason: 'Fixture'});
  await enqueueSubmission(f.appRoot, {requestId: 'migrate-confirmed-001', applicationId: saved.applicationId, expectedVersion: saved.version, confirmedSubmitted: true, campaign: 'Job search', submittedBy: 'agent', submissionState: 'submitted', company: 'Example', role: 'Software Engineer', category: 'SDE', appliedAt: '2026-12-05', url: 'https://example.test/jobs/1', resumeId: resume.id});
  for (const dir of ['attachments', 'assignments', 'interview-prep', 'exports', 'work', 'logs']) {
    await mkdir(path.join(f.appRoot, dir), {recursive: true});
    await writeFile(path.join(f.appRoot, dir, 'fixture.txt'), 'Fictional ' + dir);
  }
  await writeFile(path.join(f.appRoot, 'program-marker.mjs'), 'Program code stays behind.');
  const original = await readFile(path.join(store.dataDir, 'applications.json'));
  const originalEvents = await readFile(path.join(store.dataDir, 'events.jsonl'));
  const preview = await migrateWorkspace({...f, sourceRoot: f.appRoot, dryRun: true, env: {}});
  assert.equal(preview.counts.applications, 1);
  await assert.rejects(stat(f.dataRoot), {code: 'ENOENT'});
  const result = await migrateWorkspace({...f, sourceRoot: f.appRoot, env: {}});
  assert.equal(result.state, 'verified');
  const moved = new JsonStore(f.dataRoot), current = await moved.read();
  assert.equal(current.applications.applications[0].id, saved.applicationId);
  assert.equal(current.applications.applications[0]._version, saved.version);
  assert.deepEqual(await readFile(path.join(moved.dataDir, 'applications.json')), original);
  assert.deepEqual(await readFile(path.join(moved.dataDir, 'events.jsonl')), originalEvents);
  assert.deepEqual(await readFile(path.join(f.dataRoot, resume.path)), bytes);
  assert.deepEqual(await readFile(path.join(store.dataDir, 'applications.json')), original);
  assert.equal((await submissionStatus(f.dataRoot, 'migrate-confirmed-001')).state, 'pending');
  assert.equal((await submissionStatus(f.appRoot, 'migrate-confirmed-001')).state, 'pending');
  for (const dir of ['attachments', 'assignments', 'interview-prep', 'exports', 'work', 'logs']) assert.equal(await readFile(path.join(f.dataRoot, dir, 'fixture.txt'), 'utf8'), 'Fictional ' + dir);
  await assert.rejects(stat(path.join(f.dataRoot, 'program-marker.mjs')), {code: 'ENOENT'});
  await assert.rejects(migrateWorkspace({...f, sourceRoot: f.appRoot, env: {}}), /already exists/);
});

test('migration refuses a running workspace, interrupted transaction and symlinked materials', async t => {
  const f = await fixture(t);
  await initializeWorkspace(f.appRoot);
  const release = await acquireRuntimeLease(f.appRoot);
  await assert.rejects(migrateWorkspace({...f, sourceRoot: f.appRoot, env: {}}), /in use/);
  await release();
  const pending = path.join(f.appRoot, 'data/2026-fall/.pending-transaction.json');
  await writeFile(pending, '{}');
  await assert.rejects(migrateWorkspace({...f, sourceRoot: f.appRoot, env: {}}), /interrupted save/);
  await rm(pending);
  await symlink(f.base, path.join(f.appRoot, 'attachments'));
  await assert.rejects(migrateWorkspace({...f, sourceRoot: f.appRoot, env: {}}), /symbolic links/);
  await assert.rejects(stat(f.dataRoot), {code: 'ENOENT'});
});

test('unfinished migration cannot become an active workspace or accept queued submissions', async t => {
  const f = await fixture(t);
  await mkdir(path.join(f.dataRoot, '.local'), {recursive: true});
  await writeFile(path.join(f.dataRoot, '.local/migration.json'), JSON.stringify({state: 'needs_review'}));
  assert.throws(() => resolveRuntimePaths({...f, env: {}}), /incomplete/);
  await rm(path.join(f.dataRoot, '.local/migration.json'));
  const release = await acquireRuntimeLease(f.dataRoot, 'migration');
  try {await assert.rejects(enqueueSubmission(f.dataRoot, {requestId: 'blocked-submission-001', expectedVersion: 0, confirmedSubmitted: true, campaign: 'Job search', submittedBy: 'agent', submissionState: 'submitted', company: 'Example', role: 'AI Engineer', category: 'AI', appliedAt: '2026-12-05', url: 'https://example.test/jobs/1', resumeId: 'fixture'}), /migration is in progress/);}
  finally {await release();}
});

test('service persists the selected data directory; logs and receipts no longer use the program tree', async t => {
  const f = await fixture(t);
  const definition = launchAgentDefinition({root: f.appRoot, dataRoot: f.dataRoot, nodePath: process.execPath, userHome: f.base});
  assert.equal(definition.WorkingDirectory, f.appRoot);
  assert.equal(definition.EnvironmentVariables.CAREER_HUB_DATA_DIR, f.dataRoot);
  assert.equal(definition.EnvironmentVariables.CAREER_DESK_ROOT, undefined);
  assert.equal(definition.StandardOutPath, path.join(f.dataRoot, 'logs/stdout.log'));
  assert.equal(definition.StandardErrorPath, path.join(f.dataRoot, 'logs/stderr.log'));
  assert.ok(!JSON.stringify(definition).includes('OPENAI_API_KEY'));
});
