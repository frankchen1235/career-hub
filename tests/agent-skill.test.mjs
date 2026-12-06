import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {mkdtemp, readFile, writeFile, readdir, rm, stat, symlink, mkdir} from 'node:fs/promises';
import {setupAgent} from '../scripts/setup-agent.mjs';
import {initializeWorkspace} from '../scripts/init-workspace.mjs';
import {APP_ROOT, physicalPath} from '../local/runtime-paths.mjs';

async function fixture(t, initialize = true) {
  const root = physicalPath(await mkdtemp(path.join(os.tmpdir(), 'career-agent-setup-')));
  t.after(() => rm(root, {recursive: true, force: true}));
  const dataRoot = path.join(root, 'user-data');
  if (initialize) await initializeWorkspace(dataRoot);
  return {root, dataRoot};
}

test('agent setup preview performs no writes and setup preserves all authoritative record bytes', async t => {
  const f = await fixture(t);
  const data = path.join(f.dataRoot, 'data/2026-fall');
  const before = await Promise.all((await readdir(data)).map(async name => [name, await readFile(path.join(data, name))]));
  const plan = await setupAgent({...f, dryRun: true, env: {}});
  assert.equal(plan.files.length, 4);
  assert.ok(plan.files.every(f => f.action === 'create'));
  await assert.rejects(stat(path.join(f.dataRoot, 'agent')), {code: 'ENOENT'});
  const result = await setupAgent({...f, env: {}});
  assert.equal(result.created.length, 4);
  assert.equal(result.installed, false);
  assert.equal(result.externalActionsStarted, false);
  for (const [name, bytes] of before) assert.deepEqual(await readFile(path.join(data, name)), bytes);
  const candidate = JSON.parse(await readFile(path.join(f.dataRoot, 'agent/application-profile.json'), 'utf8'));
  assert.equal(candidate.candidate.fullName, null);
  assert.equal(candidate.candidate.email, null);
  assert.equal(candidate.workAuthorization.requiresSponsorship, null);
  assert.equal(candidate.availability.earliestStartDate, null);
  const preferences = JSON.parse(await readFile(path.join(f.dataRoot, 'agent/preferences.json'), 'utf8'));
  assert.equal(preferences.timeZone, null);
  assert.equal(preferences.campaign, null);
  assert.equal(preferences.followUps.afterApplicationBatch, false);
  const connection = JSON.parse(await readFile(path.join(f.dataRoot, 'agent/connection.json'), 'utf8'));
  assert.equal(connection.userDataDirectory, f.dataRoot);
  assert.equal(connection.appDirectory, physicalPath(APP_ROOT));
  assert.ok(!JSON.stringify(connection).includes('OPENAI_API_KEY'));
  assert.equal((await stat(path.join(f.dataRoot, 'agent'))).mode & 0o777, 0o700);
  for (const file of result.created) assert.equal((await stat(file)).mode & 0o777, 0o600);
});

test('rerunning setup retains user-edited profiles, connections, spreadsheet and PDF and only creates missing files', async t => {
  const f = await fixture(t);
  await setupAgent({...f, env: {}});
  const profile = path.join(f.dataRoot, 'agent/application-profile.json');
  const connection = path.join(f.dataRoot, 'agent/connection.json');
  const bytes = Buffer.from('{"candidate":{"fullName":"Example Candidate"},"customNotes":"User-owned notes"}\n');
  await writeFile(profile, bytes);
  await writeFile(connection, 'User-owned connection content preserved byte-for-byte.');
  const workbook = path.join(f.dataRoot, 'existing.xlsx'), pdf = path.join(f.dataRoot, 'existing.pdf');
  await writeFile(workbook, 'Synthetic spreadsheet preservation bytes');
  await writeFile(pdf, '%PDF-1.4\nSynthetic PDF bytes');
  await rm(path.join(f.dataRoot, 'agent/preferences.json'));
  const result = await setupAgent({...f, env: {PORT: '5199', OPENAI_API_KEY: 'not-persisted'}});
  assert.equal(result.created.length, 1);
  assert.equal(result.preserved.length, 3);
  assert.deepEqual(await readFile(profile), bytes);
  assert.equal(await readFile(connection, 'utf8'), 'User-owned connection content preserved byte-for-byte.');
  assert.equal(await readFile(workbook, 'utf8'), 'Synthetic spreadsheet preservation bytes');
  assert.equal(await readFile(pdf, 'utf8'), '%PDF-1.4\nSynthetic PDF bytes');
  assert.ok(!(await readFile(result.created[0], 'utf8')).includes('not-persisted'));
});

test('parallel setup uses exclusive creation and leaves no partial files or overwritten settings', async t => {
  const f = await fixture(t);
  const results = await Promise.all([setupAgent({...f, env: {}}), setupAgent({...f, env: {}})]);
  assert.equal(results.reduce((n, r) => n + r.created.length, 0), 4);
  assert.deepEqual((await readdir(path.join(f.dataRoot, 'agent'))).sort(), ['application-profile.json', 'confirmed-answers.json', 'connection.json', 'preferences.json']);
  for (const file of await readdir(path.join(f.dataRoot, 'agent'))) JSON.parse(await readFile(path.join(f.dataRoot, 'agent', file), 'utf8'));
});

test('setup refuses uninitialized roots and symlinked configurations without modifying their targets', async t => {
  const f = await fixture(t, false);
  await assert.rejects(setupAgent({...f, env: {}}), /Initialize or migrate/);
  await assert.rejects(stat(f.dataRoot), {code: 'ENOENT'});
  await initializeWorkspace(f.dataRoot);
  const external = path.join(f.root, 'external'); await mkdir(external);
  await symlink(external, path.join(f.dataRoot, 'agent'));
  await assert.rejects(setupAgent({...f, env: {}}), /real directory/);
  assert.deepEqual(await readdir(external), []);
  await rm(path.join(f.dataRoot, 'agent'));
  await mkdir(path.join(f.dataRoot, 'agent'));
  const target = path.join(external, 'unchanged.json'); await writeFile(target, 'Original private file');
  await symlink(target, path.join(f.dataRoot, 'agent/application-profile.json'));
  await assert.rejects(setupAgent({...f, env: {}}), /not a regular file/);
  assert.equal(await readFile(target, 'utf8'), 'Original private file');
  assert.deepEqual(await readdir(path.join(f.dataRoot, 'agent')), ['application-profile.json']);
});

test('setup CLI resolves an explicitly selected workspace independently of cwd and supports a read-only preview', async t => {
  const f = await fixture(t);
  const env = {...process.env, CAREER_HUB_DATA_DIR: f.dataRoot}; delete env.CAREER_DESK_ROOT;
  const preview = spawnSync(process.execPath, [path.join(APP_ROOT, 'scripts/setup-agent.mjs'), '--dry-run'], {cwd: f.root, env, encoding: 'utf8'});
  assert.equal(preview.status, 0, preview.stderr);
  assert.equal(JSON.parse(preview.stdout).userDataDirectory, f.dataRoot);
  await assert.rejects(stat(path.join(f.dataRoot, 'agent')), {code: 'ENOENT'});
  const saved = spawnSync(process.execPath, [path.join(APP_ROOT, 'scripts/setup-agent.mjs')], {cwd: f.root, env, encoding: 'utf8'});
  assert.equal(saved.status, 0, saved.stderr);
  assert.equal(JSON.parse(saved.stdout).created.length, 4);
});
