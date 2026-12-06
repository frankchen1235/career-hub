import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, readdir, rm, access, symlink} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {JsonStore} from '../local/json-store.mjs';
import {openWorkspace, browseDirectories} from '../local/onboarding.mjs';
import {candidateSettings, saveCandidateSettings} from '../local/candidate-settings.mjs';
import {physicalPath, resolveRuntimePaths, rememberDataRoot, workspaceLocationFile} from '../local/runtime-paths.mjs';
import {initializeWorkspace} from '../scripts/init-workspace.mjs';
import {addResume} from '../local/operations.mjs';
import {profileFields, validateProfile, validatePreferences} from '../shared/candidate-settings.mjs';
import {localApi} from '../local/router.mjs';

const origin = 'http://127.0.0.1:5174';
const blankProfile = profileFields({});
const search = {roleCategories: ['AI', 'DS'], jobTitles: ['AI Engineer'], locations: ['Demo city'], experienceLevels: ['Entry level'], workArrangements: ['Remote'], maxPostingAgeHours: 48, willingToRelocate: null, travelPercentLimit: 20, salaryExpectation: 'Negotiable'};
async function fixture(t) {
  const base = physicalPath(await mkdtemp(path.join(os.tmpdir(), 'career-onboarding-'))), appRoot = path.join(base, 'program'), dataRoot = path.join(base, 'workspace'), home = path.join(base, 'home');
  await mkdir(appRoot); await mkdir(home);
  t.after(() => rm(base, {recursive: true, force: true}));
  return {base, appRoot, dataRoot, home};
}
async function payload(store, changes = {}, requestId = 'setup-settings-request-001') {
  const saved = await candidateSettings(store);
  return {requestId, expectedVersion: saved.version, expectedFingerprint: saved.fingerprint, ...changes};
}

test('a fresh server can offer setup without creating a workspace; chosen data root persists for all adapters', async t => {
  const f = await fixture(t), options = {appRoot: f.appRoot, home: f.home, env: {}};
  const paths = resolveRuntimePaths({...options, dataRoot: path.join(f.base, 'recommended')});
  const workspace = await openWorkspace({paths, env: {}, remember: root => rememberDataRoot(root, options)});
  t.after(() => workspace.close());
  assert.equal((await workspace.status()).required, true);
  assert.equal(workspace.store, null);
  await assert.rejects(access(paths.dataRoot), {code: 'ENOENT'});
  const started = await workspace.start(f.dataRoot);
  assert.equal(started.initialized, true); assert.equal(started.required, true);
  assert.equal(started.directoryLocked, true);
  assert.equal(workspace.store.root, f.dataRoot);
  assert.equal((await workspace.store.read()).applications.applications.length, 0);
  const selected = resolveRuntimePaths(options);
  assert.equal(selected.dataRoot, f.dataRoot);
  assert.equal(resolveRuntimePaths({...options, env: {CAREER_HUB_DATA_DIR: path.join(f.base, 'override')}}).dataRoot, path.join(f.base, 'override'));
  assert.equal(JSON.parse(await readFile(workspaceLocationFile(options))).dataRoot, f.dataRoot);
  assert.deepEqual(await readdir(f.appRoot), []);
});

test('web setup preserves rich candidate facts and confirmed answers, uploads exact PDF bytes, and resumes after restart', async t => {
  const f = await fixture(t); await initializeWorkspace(f.dataRoot);
  const store = new JsonStore(f.dataRoot); await mkdir(path.join(f.dataRoot, 'agent'));
  const rich = {schemaVersion: 1, candidate: {education: [{school: 'Demo University'}], employment: [{company: 'Demo employer'}], projects: [{name: 'Demo project'}]}, customHostField: 'Keep this', evidence: [{source: 'User-confirmed fixture'}]};
  await writeFile(path.join(f.dataRoot, 'agent/application-profile.json'), JSON.stringify(rich));
  const answers = '{"schemaVersion":1,"answers":[{"question":"Demo","answer":"Confirmed"}]}\n';
  await writeFile(path.join(f.dataRoot, 'agent/confirmed-answers.json'), answers);
  const p = await payload(store, {profile: {...blankProfile, fullName: 'Demo Candidate', email: 'candidate@example.test', links: ['https://example.test/portfolio'], requiresSponsorship: false}});
  const result = await saveCandidateSettings(store, p, {origin});
  assert.equal(result.version, 1);
  const retry = await saveCandidateSettings(store, p, {origin}); assert.equal(retry.duplicate, true);
  const saved = await candidateSettings(store);
  assert.equal(saved.profile.candidate.fullName, 'Demo Candidate'); assert.equal(saved.profile.workAuthorization.requiresSponsorship, false);
  assert.deepEqual(saved.profile.candidate.education, rich.candidate.education);
  assert.deepEqual(saved.profile.candidate.employment, rich.candidate.employment);
  assert.deepEqual(saved.profile.candidate.projects, rich.candidate.projects);
  assert.equal(saved.profile.customHostField, rich.customHostField);
  assert.equal(await readFile(path.join(f.dataRoot, 'agent/confirmed-answers.json'), 'utf8'), answers);
  assert.equal(saved.profile.resumePreferences, undefined);
  assert.equal(saved.preferences.followUps.afterApplicationBatch, false);
  const pdf = Buffer.from('%PDF-1.4\nDemo candidate resume\n%%EOF');
  const resume = await addResume(store, {requestId: 'setup-resume-upload-001', name: 'Demo.pdf', category: 'AI', base64: pdf.toString('base64')});
  const workspace = await openWorkspace({paths: resolveRuntimePaths({...f, env: {}}), env: {}, remember: async () => {}});
  assert.equal((await workspace.status()).required, true);
  assert.equal((await workspace.status()).candidate.profile.candidate.fullName, 'Demo Candidate');
  assert.equal((await workspace.status()).resumes[0].id, resume.id);
  const settings = await store.getWorkspaceSettings();
  const {schemaVersion, _version, updatedAt, ...fields} = settings;
  await saveCandidateSettings(store, await payload(store, {preferences: search, settings: {...fields, workspaceName: 'Demo search', campaigns: ['Job search', 'Demo campaign'], activeCampaign: 'Demo campaign', timeZone: 'Asia/Shanghai'}, expectedSettingsVersion: _version, completeOnboarding: true}, 'setup-finish-request-001'), {origin});
  const done = await workspace.status(); assert.equal(done.required, false);
  assert.equal(done.candidate.preferences.timeZone, 'Asia/Shanghai'); assert.equal(done.candidate.preferences.campaign, 'Demo campaign');
  assert.deepEqual(done.candidate.preferences.search, search);
  assert.equal(done.candidate.preferences.followUps.afterApplicationBatch, false);
  assert.equal((await store.read()).applications.applications.length, 0);
  assert.deepEqual(await readFile(path.join(f.dataRoot, resume.path)), pdf);
  assert.equal(JSON.parse(await readFile(path.join(f.dataRoot, 'agent/connection.json'))).userDataDirectory, f.dataRoot);
  assert.ok((await readdir(path.join(f.dataRoot, 'backups'))).some(name => name.startsWith('candidate-')));
  await workspace.close();
  const restarted = await openWorkspace({paths: resolveRuntimePaths({...f, env: {}}), env: {}, remember: async () => {}});
  assert.equal((await restarted.status()).required, false); await restarted.close();
});

test('stale tabs, externally edited profiles and invalid input cannot overwrite candidate files', async t => {
  const f = await fixture(t); await initializeWorkspace(f.dataRoot); const store = new JsonStore(f.dataRoot);
  const old = await payload(store, {profile: {...blankProfile, fullName: 'Demo one'}});
  await saveCandidateSettings(store, old, {origin});
  await assert.rejects(saveCandidateSettings(store, {...old, requestId: 'setup-stale-request-001', profile: {...blankProfile, fullName: 'Demo two'}}, {origin}), /changed elsewhere/);
  const external = await payload(store, {preferences: search}, 'setup-external-request-001');
  const file = path.join(f.dataRoot, 'agent/application-profile.json'), edited = JSON.parse(await readFile(file)); edited.custom = 'External edit'; await writeFile(file, JSON.stringify(edited));
  await assert.rejects(saveCandidateSettings(store, external, {origin}), /changed elsewhere/);
  const before = await readFile(file);
  for (const profile of [{...blankProfile, email: 'not an email'}, {...blankProfile, links: ['javascript:alert(1)']}, {...blankProfile, earliestStartDate: '2027-02-30'}, {...blankProfile, requiresSponsorship: 'unknown'}, {...blankProfile, fullName: 'x\ninvalid'}]) {
    await assert.rejects(saveCandidateSettings(store, await payload(store, {profile}), {origin}), {status: 400});
  }
  assert.deepEqual(await readFile(file), before);
  await writeFile(path.join(f.dataRoot, 'agent/preferences.json'), 'bad JSON');
  await assert.rejects(candidateSettings(store), /not been overwritten/);
  assert.equal(await readFile(path.join(f.dataRoot, 'agent/preferences.json'), 'utf8'), 'bad JSON');
  assert.throws(() => validatePreferences({...search, travelPercentLimit: 101}), {status: 400});
  assert.throws(() => validatePreferences({...search, roleCategories: ['invented']}), {status: 400});
  assert.equal(validateProfile(blankProfile).requiresSponsorship, null);
});

test('data selection refuses program paths, existing files, partial workspaces, symlinks and environment mismatches', async t => {
  const f = await fixture(t), paths = resolveRuntimePaths({...f, env: {}});
  const workspace = await openWorkspace({paths, env: {}, remember: async () => {}}); t.after(() => workspace.close());
  for (const directory of [f.appRoot, path.join(f.appRoot, 'data'), f.base]) await assert.rejects(workspace.start(directory), /separate/);
  const occupied = path.join(f.base, 'occupied'); await mkdir(occupied); await writeFile(path.join(occupied, 'keep.txt'), 'Keep');
  await assert.rejects(workspace.start(occupied), /empty folder/);
  assert.equal(await readFile(path.join(occupied, 'keep.txt'), 'utf8'), 'Keep');
  const partial = path.join(f.base, 'partial'); await mkdir(path.join(partial, '.local'), {recursive: true}); await writeFile(path.join(partial, '.local/pending.json'), '{}');
  await assert.rejects(workspace.start(partial), /runtime data/);
  await symlink(f.appRoot, path.join(f.base, 'program-alias'));
  await assert.rejects(workspace.start(path.join(f.base, 'program-alias/data')), /separate/);
  const pinned = await openWorkspace({paths, env: {CAREER_HUB_DATA_DIR: f.dataRoot}, remember: async () => {}});
  await assert.rejects(pinned.start(path.join(f.base, 'different')), /explicit data directory/); await pinned.close();
  await workspace.start(f.dataRoot);
  await assert.rejects(workspace.start(path.join(f.base, 'move')), /already open/);
  const file = path.join(f.dataRoot, 'agent'); await symlink(f.appRoot, file);
  await assert.rejects(candidateSettings(workspace.store), /Symbolic links/);
});

test('existing populated workspaces are not forced into setup; folder browser is read-only', async t => {
  const f = await fixture(t); await initializeWorkspace(f.dataRoot, {demo: true});
  const workspace = await openWorkspace({paths: resolveRuntimePaths({...f, env: {}}), env: {}, remember: async () => {}}); t.after(() => workspace.close());
  const before = await readFile(path.join(f.dataRoot, 'data/2026-fall/applications.json'));
  assert.equal((await workspace.status()).required, false);
  assert.equal((await workspace.status()).directoryLocked, true);
  assert.deepEqual(await readFile(path.join(f.dataRoot, 'data/2026-fall/applications.json')), before);
  await mkdir(path.join(f.home, 'Demo folder')); await writeFile(path.join(f.home, 'file.txt'), 'Not a folder');
  const folders = await browseDirectories(undefined, {home: f.home});
  assert.deepEqual(folders.folders.map(d => d.name), ['Demo folder']);
  await assert.rejects(browseDirectories('relative', {home: f.home}), /absolute/);
  assert.equal((await workspace.store.read()).applications.applications.length, JSON.parse(before).applications.length);
});

test('candidate API requires local identity and same-origin writes', async t => {
  const f = await fixture(t); await initializeWorkspace(f.dataRoot); const store = new JsonStore(f.dataRoot), env = {DB: store};
  const headers = {origin, 'content-type': 'application/json', 'oai-authenticated-user-id': 'local-owner', 'oai-authenticated-user-email': 'owner@example.test'};
  const request = (h, body) => localApi(new Request(origin + '/api/candidate-settings', {method: body ? 'POST' : 'GET', headers: h, ...(body ? {body: JSON.stringify(body)} : {})}), env);
  assert.equal((await request({})).status, 401);
  assert.equal((await request(headers)).status, 200);
  const p = await payload(store, {profile: blankProfile});
  assert.equal((await request({...headers, origin: 'https://other.example.test'}, p)).status, 403);
  assert.equal((await request({...headers, 'content-type': 'text/plain'}, p)).status, 415);
  assert.equal((await request(headers, p)).status, 200);
});

test('interrupted profile and preference writes recover together, and the original request remains retry-safe', async t => {
  const f = await fixture(t); await initializeWorkspace(f.dataRoot); const store = new JsonStore(f.dataRoot);
  const request = await payload(store, {profile: {...blankProfile, fullName: 'Demo recovered candidate'}, preferences: search}, 'setup-recovery-request-001');
  const atomic = store.atomic.bind(store); let interrupted = false;
  store.atomic = async (relative, contents) => {
    await atomic(relative, contents);
    if (relative === 'agent/application-profile.json' && !interrupted) {interrupted = true; throw Error('Synthetic interruption');}
  };
  await assert.rejects(saveCandidateSettings(store, request, {origin}), /Synthetic interruption/);
  const recovered = new JsonStore(f.dataRoot), current = await candidateSettings(recovered);
  assert.equal(current.version, 1);
  assert.equal(current.profile.candidate.fullName, 'Demo recovered candidate');
  assert.deepEqual(current.preferences.search, search);
  assert.equal((await saveCandidateSettings(recovered, request, {origin})).duplicate, true);
  await assert.rejects(access(path.join(recovered.dataDir, '.pending-transaction.json')), {code: 'ENOENT'});
  assert.equal((await recovered.read()).events.filter(e => e.type === 'candidate_settings_saved').length, 1);
});

test('legacy data prevents implicit initialization, while a failed location save retains the initialized workspace', async t => {
  const f = await fixture(t), paths = resolveRuntimePaths({...f, env: {}});
  await mkdir(path.join(f.appRoot, 'data/2026-fall'), {recursive: true});
  const legacy = path.join(f.appRoot, 'data/2026-fall/applications.json'); await writeFile(legacy, '{"synthetic":"original"}');
  const blocked = await openWorkspace({paths, env: {}, remember: async () => {}});
  assert.equal((await blocked.status()).legacyData, true);
  await assert.rejects(blocked.start(f.dataRoot), /older product copy/);
  assert.equal(await readFile(legacy, 'utf8'), '{"synthetic":"original"}');
  await assert.rejects(access(f.dataRoot), {code: 'ENOENT'}); await blocked.close();
  await rm(path.join(f.appRoot, 'data'), {recursive: true});
  let rejectLocation = true;
  const recoverable = await openWorkspace({paths, env: {}, remember: async () => {if (rejectLocation) throw Error('Synthetic location write failure');}});
  t.after(() => recoverable.close());
  const result = await recoverable.start(f.dataRoot);
  assert.equal(result.initialized, true); assert.match(result.locationWarning, /could not be remembered/);
  assert.equal((await recoverable.store.read()).applications.applications.length, 0);
  await assert.rejects(recoverable.remember(), /location write failure/);
  rejectLocation = false; await recoverable.remember();
  assert.equal((await recoverable.status()).required, true);
});
