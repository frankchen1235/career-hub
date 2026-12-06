import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm, readdir, cp, mkdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import {JsonStore} from '../local/json-store.mjs';
import {localApi} from '../local/router.mjs';
import {saveApplication, addResume, saveAttachment, previewImport, commitImport, exportWorkspace} from '../local/operations.mjs';
import {enqueueSubmission, createSubmissionConsumer, submissionStatus} from '../local/submission-outbox.mjs';
import {initializeWorkspace} from '../scripts/init-workspace.mjs';
import {workspaceSettings, formatWorkspaceDate, activityWeeks} from '../shared/workspace-settings.mjs';
import {readImport} from '../src/importer.mjs';
import {APP_ROOT} from '../local/runtime-paths.mjs';

const origin = 'http://127.0.0.1:5174';
const headers = {origin, 'content-type': 'application/json', 'oai-authenticated-user-id': 'local-owner', 'oai-authenticated-user-email': 'owner@example.test'};
const original = {id: 'demo-existing', company: 'Demo Harbor', role: 'AI Engineer', label: 'Demo Harbor — AI Engineer', sheet: '2026 fall', appliedAt: '2026-11-01', rawStatus: 'submitted', url: 'https://jobs.example.test/legacy', notes: 'Keep the original notes'};
async function fixture(t, {fresh = false} = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'career-settings-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const store = new JsonStore(root);
  if (fresh) await initializeWorkspace(root);
  else await store.initialize({snapshot: {source: {name: 'Synthetic legacy'}, applications: [original]}});
  return {root, store};
}
async function call(store, route, payload, requestHeaders = headers) {
  const res = await localApi(new Request(origin + route, {method: payload === undefined ? 'GET' : 'POST', headers: requestHeaders, ...(payload === undefined ? {} : {body: JSON.stringify(payload)})}), {DB: store, OWNER_EMAIL: 'owner@example.test'});
  return {status: res.status, body: await res.json()};
}
function edit(settings, changes = {}, requestId = 'settings-change-0001') {
  const {schemaVersion, _version, updatedAt, ...fields} = settings;
  return {requestId, expectedVersion: _version, settings: {...fields, ...changes}};
}

test('legacy settings are inferred without rewriting files; fresh installs use a generic campaign', async t => {
  const {root, store} = await fixture(t);
  const file = path.join(store.dataDir, 'applications.json');
  const snapshot = JSON.parse(await readFile(file, 'utf8'));
  delete snapshot.workspaceSettings;
  await writeFile(file, JSON.stringify(snapshot));
  const files = await readdir(store.dataDir);
  const before = await Promise.all(files.map(f => readFile(path.join(store.dataDir, f))));
  const settings = (await call(store, '/api/settings')).body;
  assert.equal(settings.activeCampaign, '2026 fall');
  assert.equal(settings.timeZone, 'America/Los_Angeles');
  assert.equal(settings._version, 0);
  const state = (await call(store, '/api/state')).body;
  assert.deepEqual(state.settings, state.snapshot.workspaceSettings);
  assert.deepEqual(await Promise.all(files.map(f => readFile(path.join(store.dataDir, f)))), before);
  const fresh = await fixture(t, {fresh: true});
  assert.equal((await fresh.store.getWorkspaceSettings()).activeCampaign, 'Job search');
  assert.equal((await fresh.store.read()).applications.applications.length, 0);
});

test('settings changes preserve application identity, materials, private agent files and the original data directory', async t => {
  const {root, store} = await fixture(t);
  const pdf = Buffer.from('%PDF-1.4\nSynthetic settings preservation fixture\n%%EOF');
  const resume = await addResume(store, {requestId: 'settings-resume-0001', category: 'AI', base64: pdf.toString('base64')});
  const app = (await store.read()).applications.applications[0];
  const attachment = await saveAttachment(store, {requestId: 'settings-attachment-0001', applicationId: app.id, expectedVersion: app._version, name: 'demo.txt', base64: Buffer.from('Synthetic material').toString('base64')});
  const privateFile = path.join(root, 'original.xlsx'); await writeFile(privateFile, 'Synthetic workbook bytes');
  await mkdir(path.join(root, 'agent'));
  const profile = path.join(root, 'agent/preferences.json'); await writeFile(profile, '{"campaign":"User-owned preference","timeZone":null}');
  const before = await store.read();
  const protectedFiles = [profile, privateFile, path.join(root, resume.path), path.join(root, attachment.file.path), path.join(store.dataDir, 'resumes.json'), path.join(store.dataDir, 'mock-sessions.json')];
  const bytes = await Promise.all(protectedFiles.map(f => readFile(f)));
  const current = await store.getWorkspaceSettings();
  const payload = edit(current, {workspaceName: 'Demo workspace', campaigns: ['2026 fall', '2027 spring'], activeCampaign: '2027 spring', timeZone: 'Asia/Shanghai', region: 'Demo region'});
  const result = await call(store, '/api/settings', payload);
  assert.equal(result.status, 200);
  assert.equal(result.body.settings._version, 1);
  const after = await store.read();
  assert.deepEqual(after.applications.applications, before.applications.applications);
  assert.deepEqual(after.resumes, before.resumes);
  assert.deepEqual(await Promise.all(protectedFiles.map(f => readFile(f))), bytes);
  assert.equal(store.dataDir, path.join(root, 'data/2026-fall'));
  const reloaded = new JsonStore(root);
  assert.deepEqual(await reloaded.getWorkspaceSettings(), result.body.settings);
  const manifest = await call(store, '/api/revision');
  assert.equal(manifest.body.revision, after.applications._version);
  const health = await call(store, '/api/health');
  assert.equal(health.body.period, '2027 spring');
  assert.equal(health.body.timeZone, 'Asia/Shanghai');
  const exported = await exportWorkspace(store, {requestId: 'settings-export-0001'});
  assert.equal(JSON.parse(await readFile(path.join(root, exported.path), 'utf8')).snapshot.workspaceSettings.timeZone, 'Asia/Shanghai');
});

test('settings saves require authentication, valid values, current version and immutable registered campaign names', async t => {
  const {store} = await fixture(t);
  const current = await store.getWorkspaceSettings();
  assert.equal((await call(store, '/api/settings', undefined, {})).status, 401);
  assert.equal((await call(store, '/api/settings', edit(current), {...headers, origin: 'https://other.example.test'})).status, 403);
  for (const changes of [{timeZone: 'Not/AZone'}, {timeZone: '+08:00'}, {workspaceName: ''}, {region: 'x'.repeat(121)}, {campaigns: ['2026 fall', '2026 FALL']}, {campaigns: []}, {activeCampaign: 'unregistered'}, {campaigns: ['2027'], activeCampaign: '2027'}, {campaigns: ['2026 fall', '__all__']}, {campaigns: ['2026 fall', 'bad\nname']}, {unknownField: true}]) {
    assert.equal((await call(store, '/api/settings', edit(current, changes))).status, 400, JSON.stringify(changes));
  }
  const payload = edit(current, {region: 'Demo region'});
  assert.equal((await call(store, '/api/settings', payload)).status, 200);
  assert.equal((await call(store, '/api/settings', payload)).body.duplicate, true);
  assert.equal((await store.getWorkspaceSettings())._version, 1);
  assert.equal((await call(store, '/api/settings', {...payload, settings: {...payload.settings, region: 'Changed'}})).status, 409);
  assert.equal((await call(store, '/api/settings', edit(current, {}, 'settings-stale-0001'))).status, 409);
});

test('manual saves use the configured default; existing records and global duplicate detection survive campaign changes', async t => {
  const {store} = await fixture(t);
  await store.saveWorkspaceSettings(edit(await store.getWorkspaceSettings(), {campaigns: ['2026 fall', '2027 spring'], activeCampaign: '2027 spring'}));
  const pending = {requestId: 'settings-manual-0001', expectedVersion: 0, company: 'Demo Maple', role: 'Data Scientist', url: 'https://jobs.example.test/new', submissionState: 'needs_manual'};
  const result = await saveApplication(store, pending);
  assert.equal(result.campaign, '2027 spring');
  const old = (await store.read()).applications.applications.find(a => a.id === original.id);
  await saveApplication(store, {requestId: 'settings-old-edit-0001', applicationId: old.id, expectedVersion: old._version, notes: 'A new note'});
  assert.equal((await store.read()).applications.applications.find(a => a.id === old.id).sheet, '2026 fall');
  await assert.rejects(saveApplication(store, {...pending, requestId: 'settings-duplicate-0001', campaign: '2026 fall'}), /already exists/);
  await assert.rejects(saveApplication(store, {requestId: 'settings-move-0001', applicationId: result.applicationId, expectedVersion: 1, campaign: '2026 fall'}), /original campaign/);
  await assert.rejects(saveApplication(store, {...pending, requestId: 'settings-unknown-0001', campaign: 'Not registered', url: 'https://jobs.example.test/unknown'}), /Register this campaign/);
});

test('reviewed imports preserve campaign identity and are invalidated by intervening settings changes', async t => {
  const {store} = await fixture(t);
  await store.saveWorkspaceSettings(edit(await store.getWorkspaceSettings(), {campaigns: ['2026 fall', '2027 spring'], activeCampaign: '2027 spring'}));
  const input = {applications: [{company: 'Demo Quartz', role: 'Engineer', sheet: '2027 spring', appliedAt: '2027-01-01', rawStatus: 'submitted', url: 'https://jobs.example.test/import'}]};
  const preview = previewImport(await store.read(), input);
  await commitImport(store, {...input, requestId: 'settings-import-0001', previewToken: preview.token, confirmed: true});
  const app = (await store.read()).applications.applications.find(a => a.company === 'Demo Quartz');
  assert.equal(app.sheet, '2027 spring');
  const conflict = previewImport(await store.read(), {applications: [{...app, sheet: '2026 fall'}]});
  assert.equal(conflict.conflicts, 1);
  const next = {applications: [{...input.applications[0], url: 'https://jobs.example.test/import-next'}]};
  const stale = previewImport(await store.read(), next);
  await store.saveWorkspaceSettings(edit(await store.getWorkspaceSettings(), {timeZone: 'UTC'}, 'settings-timezone-0001'));
  await assert.rejects(commitImport(store, {...next, requestId: 'settings-stale-import-0001', previewToken: stale.token, confirmed: true}), /Data changed/);
});

test('queued agent submissions pin the campaign across settings changes, and wrong-campaign readbacks require review', async t => {
  const {root, store} = await fixture(t);
  const resume = await addResume(store, {requestId: 'settings-queue-resume-0001', category: 'AI', base64: Buffer.from('%PDF-1.4\nSynthetic\n%%EOF').toString('base64')});
  await store.saveWorkspaceSettings(edit(await store.getWorkspaceSettings(), {campaigns: ['2026 fall', '2027 spring'], activeCampaign: '2027 spring'}));
  const request = {requestId: 'settings-queued-0001', campaign: '2027 spring', expectedVersion: 0, company: 'Demo Cedar', role: 'AI Engineer', category: 'AI', resumeId: resume.id, submittedBy: 'agent', confirmedSubmitted: true, submissionState: 'submitted', appliedAt: '2027-01-01', url: 'https://jobs.example.test/queue'};
  await enqueueSubmission(root, request);
  await store.saveWorkspaceSettings(edit(await store.getWorkspaceSettings(), {activeCampaign: '2026 fall'}, 'settings-switch-back-0001'));
  const readApplication = async id => (await store.read()).applications.applications.find(a => a.id === id);
  await createSubmissionConsumer({root, save: p => saveApplication(store, p), readApplication}).drain();
  assert.equal((await submissionStatus(root, request.requestId)).state, 'verified');
  assert.equal((await submissionStatus(root, request.requestId)).campaign, '2027 spring');
  const second = {...request, requestId: 'settings-queued-wrong-0001', url: 'https://jobs.example.test/queue-second'};
  await enqueueSubmission(root, second);
  await createSubmissionConsumer({root, save: p => saveApplication(store, p), readApplication: async id => ({...await readApplication(id), sheet: '2026 fall'})}).drain();
  assert.equal((await submissionStatus(root, second.requestId)).state, 'needs_review');
  assert.equal((await store.read()).applications.applications.length, 3);
});

test('calendar dates are stable, timestamps follow the selected zone and activity weeks use its current day', () => {
  for (const zone of ['Asia/Shanghai', 'America/Los_Angeles', 'Pacific/Kiritimati', 'UTC']) assert.equal(formatWorkspaceDate('2027-01-01', zone, {long: true}), 'Jan 1, 2027');
  assert.match(formatWorkspaceDate('2027-01-01T00:30:00Z', 'America/Los_Angeles', {long: true, time: true}), /Dec 31, 2026.*4:30/);
  assert.match(formatWorkspaceDate('2027-01-01T00:30:00Z', 'Asia/Shanghai', {long: true, time: true}), /Jan 1, 2027.*8:30/);
  assert.match(formatWorkspaceDate('2027-03-14T06:30:00Z', 'America/New_York', {time: true}), /1:30/);
  assert.match(formatWorkspaceDate('2027-03-14T07:30:00Z', 'America/New_York', {time: true}), /3:30/);
  assert.equal(formatWorkspaceDate('2027-02-30', 'UTC'), 'Not recorded');
  const now = Date.parse('2027-01-03T00:30:00Z');
  assert.equal(activityWeeks([{appliedAt: '2027-01-03'}], 'UTC', now).at(-1).n, 1);
  assert.equal(activityWeeks([{appliedAt: '2027-01-03'}], 'America/Los_Angeles', now).at(-1).n, 0);
});

test('CSV import uses workspace campaigns and exports round-trip their sheet identity', async t => {
  const settings = {campaigns: ['2027 spring', '2027 summer'], activeCampaign: '2027 spring'};
  const csv = 'company,role,sheet,appliedAt,url\nDemo Cedar,AI Engineer,2027 summer,2027-01-01,https://jobs.example.test/csv\n';
  const file = {name: 'demo.csv', size: csv.length, lastModified: 0, text: async () => csv};
  const parsed = await readImport(file, settings);
  assert.equal(parsed.applications[0].sheet, '2027 summer');
  assert.equal(parsed.applications[0].appliedAt, '2027-01-01');
  const {root, store} = await fixture(t, {fresh: true});
  await store.saveWorkspaceSettings(edit(await store.getWorkspaceSettings(), {campaigns: ['Job search', ...settings.campaigns], activeCampaign: settings.activeCampaign}));
  const preview = previewImport(await store.read(), parsed);
  await commitImport(store, {...parsed, requestId: 'settings-csv-import-0001', previewToken: preview.token, confirmed: true});
  const exported = await exportWorkspace(store, {requestId: 'settings-csv-export-0001', format: 'csv'});
  const output = await readFile(path.join(root, exported.path), 'utf8');
  const roundtrip = await readImport({...file, text: async () => output}, settings);
  assert.equal(roundtrip.applications[0].sheet, '2027 summer');
  assert.equal(roundtrip.applications[0].appliedAt, '2027-01-01');
});

test('explicit isolated demo initialization preserves legacy source data, while an implicit fresh workspace is refused', async t => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'career-settings-init-'));
  t.after(() => rm(base, {recursive: true, force: true}));
  const program = path.join(base, 'program');
  for (const name of ['scripts', 'local', 'shared', 'server', 'examples', 'package.json']) await cp(path.join(APP_ROOT, name), path.join(program, name), {recursive: true});
  const legacy = new JsonStore(program);
  await legacy.initialize({snapshot: {source: {name: 'Synthetic legacy'}, applications: [original]}});
  const file = path.join(legacy.dataDir, 'applications.json'), before = await readFile(file);
  const env = {...process.env}; delete env.CAREER_HUB_DATA_DIR; delete env.CAREER_DESK_ROOT;
  const script = path.join(program, 'scripts/init-workspace.mjs');
  const refused = spawnSync(process.execPath, [script], {cwd: base, env, encoding: 'utf8'});
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /older product copy contains local data/);
  const isolated = path.join(base, 'isolated-data');
  const allowed = spawnSync(process.execPath, [script, '--demo', '--data-dir', isolated], {cwd: base, env, encoding: 'utf8'});
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.equal(JSON.parse(allowed.stdout).applicationCount, 8);
  assert.deepEqual(await readFile(file), before);
  const repeated = spawnSync(process.execPath, [script, '--demo', '--data-dir', isolated], {cwd: base, env, encoding: 'utf8'});
  assert.equal(repeated.status, 1);
  assert.deepEqual(await readFile(file), before);
});
