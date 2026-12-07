import {JOB_CATEGORIES} from '../shared/job-categories.mjs';
import {campaignLabel, LEGACY_CAMPAIGN} from '../shared/workspace-settings.mjs';
import {mkdir, readFile, open, rename, link, unlink, readdir, lstat} from 'node:fs/promises';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {activeLease} from './runtime-lease.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const sorted = value => Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k, sorted(value[k])])) : value;
const stable = value => JSON.stringify(sorted(value));
const error = (message, status = 400) => Object.assign(new Error(message), {status});
const directory = root => path.join(path.resolve(root), '.local', 'submission-outbox');
const key = requestId => hash(String(requestId));
export const isAgentSubmission = p => p?.submittedBy === 'agent' && p?.submissionState === 'submitted' && p?.confirmedSubmitted === true;

function validate(p) {
  if (p?.campaign !== undefined) campaignLabel(p.campaign);
  if (!isAgentSubmission(p) || !/^[\w:-]{8,150}$/.test(p.requestId || '') ||
      !Number.isInteger(p.expectedVersion) || p.expectedVersion < 0 ||
      !JOB_CATEGORIES.includes(p.category) ||
      !['company', 'role', 'resumeId', 'url', 'appliedAt'].every(k => typeof p[k] === 'string' && p[k].trim()) ||
      !/^https?:\/\//.test(p.url) || !/^\d{4}-\d{2}-\d{2}$/.test(p.appliedAt)) {
    throw error('A confirmed agent submission needs a stable requestId, current expectedVersion, real company/role/URL/date, category and exact resumeId.');
  }
  if (Buffer.byteLength(JSON.stringify(p)) > 100000) throw error('Submission request is too large.');
}
async function ensureDirectory(root) {
  const base = path.resolve(root);
  if ((await activeLease(base))?.kind === 'migration') throw error('User data migration is in progress. Retry this submission request after it finishes.', 503);
  await mkdir(base, {recursive: true, mode: 0o700});
  for (const relative of ['.local', '.local/submission-outbox']) {
    const p = path.join(base, relative);
    try {if ((await lstat(p)).isSymbolicLink()) throw error('Outbox directories cannot be symbolic links.');} catch (e) {if (e.code !== 'ENOENT') throw e;}
    await mkdir(p, {recursive: true, mode: 0o700});
    if ((await lstat(p)).isSymbolicLink()) throw error('Outbox directories cannot be symbolic links.');
  }
  return directory(base);
}
async function json(file) {
  if ((await lstat(file)).isSymbolicLink()) throw error('Outbox files cannot be symbolic links.');
  try {return JSON.parse(await readFile(file, 'utf8'));} catch (e) {if (e instanceof SyntaxError) throw error('Invalid outbox JSON; review the retained file.'); throw e;}
}
async function optionalJSON(file) {try {return await json(file);} catch (e) {if (e.code === 'ENOENT') return null; throw e;}}
async function atomic(file, value) {
  const temp = file + '.tmp-' + randomUUID();
  await durableWrite(temp, value);
  try {await rename(temp, file);} finally {await unlink(temp).catch(() => {});}
}
async function durableWrite(file, value) {
  const handle = await open(file, 'wx', 0o600);
  try {await handle.writeFile(JSON.stringify(value, null, 2) + '\n'); await handle.sync();} finally {await handle.close();}
}

// Queue records are private requests, not authoritative application data.
export async function enqueueSubmission(root, payload) {
  validate(payload);
  const dir = await ensureDirectory(root);
  const file = path.join(dir, key(payload.requestId) + '.request.json');
  const entry = {schemaVersion: 1, createdAt: new Date().toISOString(), payload};
  const temp = file + '.tmp-' + randomUUID();
  await durableWrite(temp, entry);
  try {await link(temp, file);} catch (e) {if (e.code !== 'EEXIST') throw e;} finally {await unlink(temp).catch(() => {});}
  const saved = await json(file);
  if (stable(saved.payload) !== stable(payload)) throw error('This requestId already has a different queued payload. Use a new requestId after reconciliation.', 409);
  return {requestId: payload.requestId, path: file, payload: saved.payload};
}
export async function submissionStatus(root, requestId) {
  if (requestId) {
    const dir = directory(root);
    const request = await optionalJSON(path.join(dir, key(requestId) + '.request.json'));
    if (!request) return null;
    const receipt = await optionalJSON(path.join(dir, key(requestId) + '.receipt.json'));
    return receipt || {requestId, state: 'pending', confirmedSaved: false, queuedAt: request.createdAt};
  }
  let files;
  try {files = await readdir(directory(root));} catch (e) {if (e.code === 'ENOENT') return {pending: 0, review: 0, verified: 0, lastSyncedAt: null}; throw e;}
  const summary = {pending: 0, review: 0, verified: 0, lastSyncedAt: null};
  for (const f of files.filter(f => /^[a-f0-9]{64}\.request\.json$/.test(f))) {
    const receipt = await optionalJSON(path.join(directory(root), f.replace('.request.json', '.receipt.json')));
    if (receipt?.state === 'verified') {
      summary.verified++;
      if (!summary.lastSyncedAt || receipt.verifiedAt > summary.lastSyncedAt) summary.lastSyncedAt = receipt.verifiedAt;
    } else if (receipt?.state === 'needs_review') summary.review++;
    else summary.pending++;
  }
  return summary;
}

// One consumer per server. All mutations use the same API as the webpage/CLI.
export function createSubmissionConsumer({root, save, readApplication, onError = () => {}}) {
  let running;
  async function consume() {
    const dir = await ensureDirectory(root);
    const files = (await readdir(dir)).filter(f => /^[a-f0-9]{64}\.request\.json$/.test(f)).sort();
    let processed = 0;
    for (const filename of files) {
      const receiptFile = path.join(dir, filename.replace('.request.json', '.receipt.json'));
      const old = await optionalJSON(receiptFile);
      if (['verified', 'needs_review'].includes(old?.state) || old?.retryAt && Date.parse(old.retryAt) > Date.now()) continue;
      if (processed++ >= 50) break;
      let payload;
      try {
        payload = (await json(path.join(dir, filename))).payload;
        validate(payload);
        if (filename !== key(payload.requestId) + '.request.json') throw error('Queue identity mismatch.');
        const result = await save(payload);
        if (!result?.applicationId || !Number.isInteger(result.version)) throw error('Save response lacks an application ID/version.', 502);
        const actual = await readApplication(result.applicationId);
        const fields = ['company', 'role', 'category', 'url', 'appliedAt', 'resumeId', 'submissionState', 'submittedBy'];
        if (actual?.id !== result.applicationId || actual?._version !== result.version || actual?.sheet !== (payload.campaign ?? LEGACY_CAMPAIGN) || fields.some(k => actual[k] !== payload[k])) {
          throw error('Saved record readback differs. Review this application; do not resubmit externally.', 409);
        }
        await atomic(receiptFile, {requestId: payload.requestId, state: 'verified', confirmedSaved: true,
          applicationId: result.applicationId, version: result.version, resumeId: actual.resumeId, campaign: actual.sheet,
          verifiedAt: new Date().toISOString(), result});
      } catch (e) {
        const retry = !e.status || e.status >= 500 || e.status === 429;
        await atomic(receiptFile, {requestId: payload?.requestId || null, state: retry ? 'pending' : 'needs_review',
          confirmedSaved: false, reason: String(e.message).slice(0, 1000), attempts: (old?.attempts || 0) + 1,
          checkedAt: new Date().toISOString(), ...(retry ? {retryAt: new Date(Date.now() + 15000).toISOString()} : {})});
        onError(e);
      }
    }
    return submissionStatus(root);
  }
  return {drain() {if (!running) running = consume().finally(() => {running = null;}); return running;}};
}
