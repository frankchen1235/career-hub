import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, readdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {JsonStore} from '../local/json-store.mjs';
import {initializeWorkspace} from '../scripts/init-workspace.mjs';
import {addResume, changeResumeStatus, updateResumeDirections, saveApplication} from '../local/operations.mjs';
import {getAgentContext} from '../local/agent-connection.mjs';
import {enqueueSubmission, createSubmissionConsumer, submissionStatus} from '../local/submission-outbox.mjs';
import {localApi} from '../local/router.mjs';

const pdf = Buffer.from('%PDF-1.4\nSynthetic reversible resume removal\n%%EOF');
async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'career-resume-status-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  await initializeWorkspace(root);
  const store = new JsonStore(root);
  const resume = await addResume(store, {requestId: 'status-upload-001', name: 'Demo.pdf', directions: ['DS'], base64: pdf.toString('base64')});
  return {store, resume};
}
const payload = (resume, extra = {}) => ({requestId: 'status-delete-001', resumeId: resume.id, expectedVersion: resume.metadataVersion, action: 'delete', confirmed: true, ...extra});

test('delete and restore retain bytes, PDF identity, backup/history and a retry-safe metadata revision', async t => {
  const {store, resume} = await fixture(t), p = payload(resume);
  await assert.rejects(changeResumeStatus(store, {...p, confirmed: false}), {status: 400});
  const deleted = await changeResumeStatus(store, p);
  assert.equal(deleted.resume.status, 'deleted');
  assert.equal(deleted.pdfRetained, true);
  assert.equal(deleted.referenceCount, 0);
  assert.equal(deleted.resume.metadataVersion, 2);
  assert.equal((await changeResumeStatus(store, p)).duplicate, true);
  assert.deepEqual(await readFile(path.join(store.root, resume.path)), pdf);
  let context = await getAgentContext(store);
  assert.equal(context.resumes.length, 0);
  assert.equal(context.retiredResumes[0].id, resume.id);
  assert.ok((await readdir(path.join(store.root, 'backups'))).length > 0);
  await assert.rejects(updateResumeDirections(store, {requestId: 'status-edit-deleted-001', resumeId: resume.id, expectedVersion: 2, directions: ['DA']}), {status: 409});
  await assert.rejects(changeResumeStatus(store, payload(resume, {requestId: 'status-stale-001', action: 'restore'})), {status: 409});
  const restored = await changeResumeStatus(store, payload(resume, {requestId: 'status-restore-001', expectedVersion: 2, action: 'restore'}));
  assert.equal(restored.resume.status, 'active');
  for (const key of ['id', 'path', 'sha256', 'version', 'createdAt']) assert.equal(restored.resume[key], resume[key]);
  context = await getAgentContext(store);
  assert.equal(context.resumes[0].id, resume.id);
  assert.equal(context.retiredResumes.length, 0);
  assert.deepEqual((await store.read()).events.filter(e => e.type.startsWith('resume_')).map(e => e.type), ['resume_registered', 'resume_deleted', 'resume_restored']);
});

test('a referenced resume can be archived while historical application references remain unchanged', async t => {
  const {store, resume} = await fixture(t);
  await saveApplication(store, {requestId: 'status-app-001', expectedVersion: 0, company: 'Demo', role: 'Data Scientist', submissionState: 'submitted', confirmedSubmitted: true, resumeId: resume.id});
  const before = (await store.read()).applications.applications;
  await assert.rejects(changeResumeStatus(store, payload(resume)), /Archive/);
  const archived = await changeResumeStatus(store, payload(resume, {requestId: 'status-archive-001', action: 'archive'}));
  assert.equal(archived.referenceCount, 1);
  assert.equal(archived.resume.status, 'archived');
  assert.deepEqual((await store.read()).applications.applications, before);
  assert.deepEqual(await readFile(path.join(store.root, resume.path)), pdf);
});

test('retiring a queued submission resume never removes the data needed for its confirmed readback', async t => {
  const {store, resume} = await fixture(t);
  const p = {requestId: 'status-queued-001', expectedVersion: 0, submittedBy: 'agent', submissionState: 'submitted', confirmedSubmitted: true, campaign: 'Job search', company: 'Demo', role: 'Data Scientist', category: 'DS', resumeId: resume.id, url: 'https://example.test/jobs/1', appliedAt: '2026-12-06'};
  await enqueueSubmission(store.root, p);
  await changeResumeStatus(store, payload(resume));
  const duplicate = await addResume(store, {requestId: 'status-duplicate-001', name: 'Again.pdf', directions: ['DA'], base64: pdf.toString('base64')});
  assert.equal(duplicate.status, 'deleted');
  assert.equal(duplicate.id, resume.id);
  const consumer = createSubmissionConsumer({root: store.root, save: p => saveApplication(store, p), readApplication: async id => (await store.read()).applications.applications.find(a => a.id === id)});
  await consumer.drain();
  assert.equal((await submissionStatus(store.root, p.requestId)).state, 'verified');
  assert.equal((await store.read()).applications.applications[0].resumeId, resume.id);
  assert.deepEqual(await readFile(path.join(store.root, resume.path)), pdf);
});

test('resume status API requires local identity, same-origin JSON and an existing version', async t => {
  const {store, resume} = await fixture(t), origin = 'http://127.0.0.1:5174';
  const headers = {origin, 'content-type': 'application/json', 'oai-authenticated-user-id': 'local-owner', 'oai-authenticated-user-email': 'owner@example.test'};
  const call = h => localApi(new Request(origin + '/api/resumes/status', {method: 'POST', headers: h, body: JSON.stringify(payload(resume))}), {DB: store});
  assert.equal((await call({'content-type': 'application/json', origin})).status, 401);
  assert.equal((await call({...headers, origin: 'https://other.example.test'})).status, 403);
  assert.equal((await call({...headers, 'content-type': 'text/plain'})).status, 403);
  assert.equal((await call(headers)).status, 200);
});
