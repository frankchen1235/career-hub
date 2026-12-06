import path from 'node:path';
import {mkdir, lstat, readFile, writeFile, rename, rm, readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {APP_ROOT, physicalPath} from '../local/runtime-paths.mjs';
import {TEMPLATE_NAME, TEMPLATE_FILES, templateFiles} from '../local/agent-template.mjs';

async function noLinks(file) {
  let current = path.parse(file).root;
  for (const name of file.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, name);
    try {if ((await lstat(current)).isSymbolicLink()) throw Error('Choose a project path without symbolic links.');} catch (e) {if (e.code !== 'ENOENT') throw e;}
  }
}
export async function installAgentTemplate({projectDirectory, appRoot = APP_ROOT} = {}) {
  if (typeof projectDirectory !== 'string' || !path.isAbsolute(projectDirectory)) throw Error('Choose an absolute, existing project directory.');
  await noLinks(projectDirectory);
  const project = physicalPath(projectDirectory);
  if (!(await lstat(project)).isDirectory()) throw Error('The selected project directory does not exist.');
  const template = await templateFiles(appRoot), parent = path.join(project, '.agents', 'skills'), destination = path.join(parent, TEMPLATE_NAME);
  await noLinks(destination);
  async function existing() {
    try {
      if (!(await lstat(destination)).isDirectory()) throw Error('An existing template path is not a directory. Nothing was replaced.');
      const names = [];
      async function scan(dir, relative = '') {for (const e of await readdir(dir, {withFileTypes: true})) {if (e.isSymbolicLink()) throw Error('An existing template contains a symbolic link. Nothing was replaced.'); const rel = relative + e.name; if (e.isDirectory()) await scan(path.join(dir, e.name), rel + '/'); else names.push(rel);}}
      await scan(destination);
      if (names.length !== TEMPLATE_FILES.length || names.some(n => !TEMPLATE_FILES.includes(n))) throw Error('A different or customized template already exists. Nothing was replaced.');
      for (const e of template.entries) if (!(await readFile(path.join(destination, e.name))).equals(e.bytes)) throw Error('A different or customized template already exists. Nothing was replaced.');
      return {installed: true, unchanged: true, directory: destination, digest: template.digest};
    } catch (e) {if (e.code === 'ENOENT') return null; throw e;}
  }
  const prior = await existing(); if (prior) return prior;
  await mkdir(parent, {recursive: true}); await noLinks(parent);
  const staging = path.join(parent, '.career-hub-install-' + randomUUID());
  await mkdir(staging, {mode: 0o700});
  try {
    for (const e of template.entries) {const file = path.join(staging, e.name); await mkdir(path.dirname(file), {recursive: true}); await writeFile(file, e.bytes, {flag: 'wx', mode: 0o600});}
    try {await rename(staging, destination);} catch (e) {if (!['EEXIST', 'ENOTEMPTY'].includes(e.code)) throw e; const concurrent = await existing(); if (!concurrent) throw e; return concurrent;}
    return {installed: true, unchanged: false, directory: destination, digest: template.digest};
  } finally {await rm(staging, {recursive: true, force: true});}
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 2 || args[0] !== '--project') throw Error('Usage: node scripts/install-agent-template.mjs --project ABSOLUTE_PROJECT_DIRECTORY');
    console.log(JSON.stringify(await installAgentTemplate({projectDirectory: args[1]}), null, 2));
  } catch (e) {console.error(e.message); process.exitCode = 1;}
}
