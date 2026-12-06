import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {initializeWorkspace} from '../scripts/init-workspace.mjs';
import {auditPublicTree} from '../scripts/audit-public.mjs';

test('first-run initialization creates empty data and refuses to overwrite it with demo records', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'career-public-init-'));
  const result = await initializeWorkspace(root);
  assert.equal(result.applicationCount, 0);
  const file = path.join(root, 'data/2026-fall/applications.json');
  const before = await readFile(file, 'utf8');
  await assert.rejects(initializeWorkspace(root, {demo: true}), /already exists/);
  assert.equal(await readFile(file, 'utf8'), before);
});
test('explicit demo initialization uses only fictional records and has no registered personal resumes', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'career-public-demo-'));
  const result = await initializeWorkspace(root, {demo: true});
  assert.equal(result.applicationCount, 8);
  const data = JSON.parse(await readFile(path.join(root, 'data/2026-fall/applications.json'), 'utf8'));
  assert.ok(data.applications.every(a => a.id.startsWith('demo-') && a.url.startsWith('https://jobs.example.test/')));
  assert.deepEqual(JSON.parse(await readFile(path.join(root, 'data/2026-fall/resumes.json'), 'utf8')).resumes, []);
});
test('source audit detects non-example email and secret-like content without echoing the value', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'career-public-audit-'));
  await writeFile(path.join(root, 'example.md'), ['person', '@', 'mail', '.', 'invalid'].join('') + '\n' + 'sk-' + 'x'.repeat(24));
  await writeFile(path.join(root, 'encoded.md'), ['person', '%40', 'mail', '%2E', 'invalid'].join(''));
  const report = await auditPublicTree(root);
  assert.ok(report.violations.some(v => v.rule === 'non-example-email'));
  assert.ok(report.violations.some(v => v.file === 'encoded.md' && v.rule === 'non-example-email'));
  assert.ok(report.violations.some(v => v.rule === 'secret-like-api-key'));
  assert.ok(report.violations.every(v => !Object.hasOwn(v, 'value')));
});
test('license attribution is preserved while additional contact details in notices are rejected', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'career-public-notices-'));
  const upstream = await readFile(new URL('../node_modules/loose-envify/LICENSE', import.meta.url), 'utf8');
  const file = path.join(root, 'THIRD_PARTY_NOTICES.md');
  await writeFile(file, upstream);
  assert.deepEqual((await auditPublicTree(root)).violations, []);
  await writeFile(file, upstream + ['candidate', '@', 'mail', '.', 'invalid'].join(''));
  assert.ok((await auditPublicTree(root)).violations.some(v => v.rule === 'non-example-email'));
  await writeFile(file, upstream.replace('Copyright (c)', 'Changed copyright (c)'));
  assert.ok((await auditPublicTree(root)).violations.some(v => v.rule === 'non-example-email'));
  await writeFile(path.join(root, 'copied.md'), upstream);
  assert.ok((await auditPublicTree(root)).violations.some(v => v.file === 'copied.md' && v.rule === 'non-example-email'));
});
