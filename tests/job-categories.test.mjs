import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {JsonStore, categoryCode} from '../local/json-store.mjs';
import {initializeWorkspace} from '../scripts/init-workspace.mjs';
import {addResume, updateResumeDirections, saveApplication, previewImport, commitImport, exportWorkspace} from '../local/operations.mjs';
import {parseCsv, rowsToApplications} from '../src/importer.mjs';
import {localApi} from '../local/router.mjs';
import {getAgentContext} from '../local/agent-connection.mjs';
import {enqueueSubmission, createSubmissionConsumer, submissionStatus} from '../local/submission-outbox.mjs';
import {JOB_CATEGORIES, categoryLabel, resumeDirections, applicationCategory} from '../shared/job-categories.mjs';
import {validatePreferences} from '../shared/candidate-settings.mjs';
import {roleCategory, applicationProgress} from '../server/analytics.mjs';

const pdf = Buffer.from('%PDF-1.4\nSynthetic multi-direction resume\n%%EOF');
const upload = {requestId: 'directions-upload-001', name: 'Demo.pdf', base64: pdf.toString('base64')};
const headers = {origin: 'http://127.0.0.1:5174', 'content-type': 'application/json', 'oai-authenticated-user-id': 'local-owner', 'oai-authenticated-user-email': 'owner@example.test'};
const call = (store, endpoint, p) => localApi(new Request(headers.origin + endpoint, {method: 'POST', headers, body: JSON.stringify(p)}), {DB: store});
async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'career-directions-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  await initializeWorkspace(root);
  return new JsonStore(root);
}

test('data science, engineering and analytics remain distinct across inference, record saves, analytics, preferences and MCP descriptors', async t => {
  const store = await fixture(t);
  for (const [role, code] of [['Data Scientist', 'DS'], ['Data Engineer', 'DE'], ['Business Intelligence Analyst', 'DA'], ['Other role', 'UNKNOWN']]) {
    assert.equal(categoryCode({role, resumeDirection: 'AI'}), code);
    const saved = await saveApplication(store, {requestId: 'category-save-' + code, expectedVersion: 0, company: 'Demo ' + code, role, submissionState: 'needs_manual'});
    const app = (await store.read()).applications.applications.find(a => a.id === saved.applicationId);
    assert.equal(app.category, code);
    assert.equal(roleCategory(app), categoryLabel(code));
    assert.equal(applicationProgress(app).role, categoryLabel(code));
  }
  const descriptor = await (await call(store, '/mcp', {jsonrpc: '2.0', id: 1, method: 'tools/list'})).json();
  assert.deepEqual(descriptor.result.tools.find(t => t.name === 'save_application').inputSchema.properties.category.enum, JOB_CATEGORIES);
  assert.deepEqual(validatePreferences({roleCategories: ['DE', 'DA', 'UNKNOWN'], jobTitles: [], locations: [], experienceLevels: [], workArrangements: [], maxPostingAgeHours: null, willingToRelocate: null, travelPercentLimit: null, salaryExpectation: null}).roleCategories, ['DE', 'DA', 'UNKNOWN']);
});

test('upload requires an explicit direction selection; duplicate PDF uploads preserve existing labels', async t => {
  const store = await fixture(t);
  for (const directions of [undefined, null, [], ['invented'], ['DS', 'DS']]) {
    await assert.rejects(addResume(store, {...upload, directions}), {status: 400});
  }
  const resume = await addResume(store, {...upload, directions: ['DE', 'DS']});
  assert.deepEqual(resume.directions, ['DS', 'DE']);
  assert.equal(resume.directionSource, 'user');
  const duplicate = await addResume(store, {...upload, requestId: 'directions-duplicate-001', directions: ['AI']});
  assert.equal(duplicate.id, resume.id);
  assert.equal(duplicate.duplicate, true);
  assert.deepEqual(duplicate.directions, resume.directions);
  assert.deepEqual(await readFile(path.join(store.root, resume.path)), pdf);
});

test('CSV export and import preserve separate engineering and analytics categories', async t => {
  const store = await fixture(t);
  for (const category of ['DE', 'DA']) await saveApplication(store, {requestId: 'csv-category-' + category, expectedVersion: 0, company: 'Demo ' + category, role: category + ' role', category});
  const exported = await exportWorkspace(store, {requestId: 'csv-category-export-001', format: 'csv'});
  const rows = await rowsToApplications([{name: 'Job search', rows: parseCsv(await readFile(path.join(store.root, exported.path), 'utf8'))}], {campaigns: ['Job search']});
  assert.deepEqual(rows.map(row => row.category), ['DE', 'DA']);
});

test('direction edits are versioned and retry-safe, preserve PDF identity and submitted references, and do not constrain job categories', async t => {
  const store = await fixture(t);
  const resume = await addResume(store, {...upload, directions: ['AI', 'DS']});
  const saved = await saveApplication(store, {requestId: 'directions-submitted-001', expectedVersion: 0, company: 'Demo', role: 'Data Engineer', category: 'DE', submissionState: 'submitted', confirmedSubmitted: true, resumeId: resume.id});
  const before = await store.read();
  const p = {requestId: 'directions-edit-001', resumeId: resume.id, expectedVersion: 1, directions: ['DE', 'DA']};
  const updated = await (await call(store, '/api/resumes/directions', p)).json();
  assert.equal(updated.metadataVersion, 2);
  assert.deepEqual(updated.directions, ['DE', 'DA']);
  for (const key of ['id', 'path', 'sha256', 'version', 'createdAt']) assert.equal(updated[key], resume[key]);
  assert.equal((await updateResumeDirections(store, p)).duplicate, true);
  await assert.rejects(updateResumeDirections(store, {...p, requestId: 'directions-stale-001', directions: ['AI']}), {status: 409});
  assert.deepEqual((await store.read()).applications.applications, before.applications.applications);
  assert.equal((await store.read()).applications.applications[0].resumeId, resume.id);
  assert.equal(saved.version, 1);
  assert.deepEqual(await readFile(path.join(store.root, resume.path)), pdf);
  const context = await getAgentContext(store);
  assert.deepEqual(context.resumes[0].directions, ['DE', 'DA']);
  assert.match(context.resumeMatchingGuidance, /actual resume content/);
  assert.match(context.resumeMatchingGuidance, /solely/);
  assert.equal(context.jobCategories.DE, 'Data engineering');
});

test('legacy labels are read without rewriting; explicit edits do not replace PDF versions or old application categories', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'career-legacy-labels-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const store = new JsonStore(root);
  await store.initialize({resumes: [{id: 'resume-demo-legacy', category: 'AI', version: 7, path: 'resumes/legacy.pdf', sha256: 'synthetic'}]});
  const file = path.join(store.dataDir, 'resumes.json'), bytes = await readFile(file);
  const legacy = (await store.read()).resumes.resumes[0];
  assert.deepEqual(resumeDirections(legacy), ['AI']);
  assert.equal((await getAgentContext(store)).resumes[0].directionSource, 'legacy');
  assert.deepEqual(await readFile(file), bytes);
  const changed = await updateResumeDirections(store, {requestId: 'legacy-label-edit-001', resumeId: legacy.id, expectedVersion: 0, directions: ['DS', 'DE']});
  assert.equal(changed.version, 7);
  assert.equal(changed.path, legacy.path);
  assert.equal(changed.category, 'AI'); // compatibility field is not the current direction list
  assert.deepEqual(resumeDirections(changed), ['DS', 'DE']);
});

test('classification edits and reviewed imports keep job filters and analytics aligned', async t => {
  const store = await fixture(t);
  const saved = await saveApplication(store, {requestId: 'aligned-create-001', expectedVersion: 0, company: 'Demo', role: 'Data Engineer', category: 'DS'});
  const r = await call(store, '/api/classification', {applicationId: saved.applicationId, expectedVersion: 1, currentStage: 'auto', roleCategory: 'Data engineering', source: 'User confirmed job function'});
  assert.equal(r.status, 200);
  let app = (await store.read()).applications.applications[0];
  assert.equal(app.category, 'DE');
  assert.equal(applicationCategory(app), 'DE');
  await saveApplication(store, {requestId: 'aligned-notes-001', applicationId: app.id, expectedVersion: app._version, notes: 'Preserve reviewed classification'});
  app = (await store.read()).applications.applications[0];
  assert.equal(roleCategory(app), 'Data engineering');
  const payload = {applications: [{id: app.id, company: 'Demo', role: 'Data Engineer', sheet: 'Job search', category: 'DA'}]};
  const preview = previewImport(await store.read(), payload);
  await commitImport(store, {...payload, requestId: 'aligned-import-001', previewToken: preview.token, confirmed: true});
  app = (await store.read()).applications.applications[0];
  assert.equal(app.category, 'DA');
  assert.equal(roleCategory(app), 'Data / Business analytics');
});

test('confirmed data engineering and analytics submissions pass the outbox with exact resume readback', async t => {
  const store = await fixture(t), resume = await addResume(store, {...upload, directions: ['DS']});
  for (const category of ['DE', 'DA', 'UNKNOWN']) {
    await enqueueSubmission(store.root, {requestId: 'direction-outbox-' + category, expectedVersion: 0, campaign: 'Job search', submittedBy: 'agent', submissionState: 'submitted', confirmedSubmitted: true, company: 'Demo ' + category, role: category + ' role', category, resumeId: resume.id, url: 'https://example.test/jobs/' + category, appliedAt: '2026-12-06'});
  }
  const consumer = createSubmissionConsumer({root: store.root, save: p => saveApplication(store, p), readApplication: async id => (await store.read()).applications.applications.find(a => a.id === id)});
  await consumer.drain();
  for (const category of ['DE', 'DA', 'UNKNOWN']) assert.equal((await submissionStatus(store.root, 'direction-outbox-' + category)).state, 'verified');
});
