import path from 'node:path';
import {readFile, lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {APP_ROOT} from './runtime-paths.mjs';

export const TEMPLATE_NAME = 'career-hub-agent';
export const TEMPLATE_FILES = ['SKILL.md', 'agents/openai.yaml', 'assets/application-profile.template.json', 'assets/preferences.template.json', 'assets/confirmed-answers.template.json', 'references/applications.md', 'references/followups.md', 'references/local-tracking.md', 'LICENSE'];
export const WORKFLOW_SECTIONS = {overview: 'SKILL.md', applications: 'references/applications.md', followups: 'references/followups.md', tracking: 'references/local-tracking.md'};
export async function templateFiles(appRoot = APP_ROOT) {
  const root = path.join(appRoot, 'skills', TEMPLATE_NAME);
  const entries = [];
  if ((await lstat(path.join(appRoot, 'skills'))).isSymbolicLink()) throw Error('The public template cannot be loaded through symbolic links.');
  for (const name of TEMPLATE_FILES) {
    if(name==='LICENSE'){
      const file=path.join(appRoot,'LICENSE');
      if(!(await lstat(file)).isFile()||(await lstat(file)).isSymbolicLink())throw Error('The public template license must be a regular file.');
      entries.push({name,bytes:await readFile(file)});continue;
    }
    let part = root;
    if (!(await lstat(root)).isDirectory() || (await lstat(root)).isSymbolicLink()) throw Error('The public template must be a real directory.');
    for (const component of name.split('/')) {part = path.join(part, component); if ((await lstat(part)).isSymbolicLink()) throw Error('The public template cannot contain symbolic links.');}
    if (!(await lstat(part)).isFile()) throw Error('A public template file is missing.');
    entries.push({name, bytes: await readFile(part)});
  }
  const hash = createHash('sha256');
  for (const {name, bytes} of entries) hash.update(name).update('\0').update(bytes).update('\0');
  return {name: TEMPLATE_NAME, root, digest: hash.digest('hex'), entries};
}
export async function workflowSection(section = 'overview', appRoot = APP_ROOT) {
  if(section==='mailbox'){const file=path.join(appRoot,'docs','RECRUITING-SYNC.md');if((await lstat(file)).isSymbolicLink())throw Error('Mailbox workflow must be a regular source file.');const text=await readFile(file,'utf8');return {name:TEMPLATE_NAME,section,text,digest:createHash('sha256').update(text).digest('hex'),availableSections:[...Object.keys(WORKFLOW_SECTIONS),'mailbox']};}
  const file = Object.hasOwn(WORKFLOW_SECTIONS, section) && WORKFLOW_SECTIONS[section];
  if (!file) throw Object.assign(Error('Choose overview, applications, followups or tracking.'), {status: 400});
  const template = await templateFiles(appRoot);
  return {name: template.name, digest: template.digest, section, text: template.entries.find(e => e.name === file).bytes.toString('utf8'), availableSections: Object.keys(WORKFLOW_SECTIONS)};
}
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const b of bytes) {crc ^= b; for (let i = 0; i < 8; i++) crc = crc & 1 ? 0xedb88320 ^ crc >>> 1 : crc >>> 1;}
  return (crc ^ 0xffffffff) >>> 0;
}
// Small, uncompressed ZIP: allowlisted public files and their license, never user data.
export async function templateArchive(appRoot = APP_ROOT) {
  const template = await templateFiles(appRoot), locals = [], central = []; let offset = 0;
  for (const entry of template.entries) {
    const name = Buffer.from(TEMPLATE_NAME + '/' + entry.name), bytes = entry.bytes, crc = crc32(bytes);
    const header = Buffer.alloc(30); header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x800, 6); header.writeUInt16LE(33, 12); header.writeUInt32LE(crc, 14); header.writeUInt32LE(bytes.length, 18); header.writeUInt32LE(bytes.length, 22); header.writeUInt16LE(name.length, 26);
    const directory = Buffer.alloc(46); directory.writeUInt32LE(0x02014b50); directory.writeUInt16LE(20, 4); directory.writeUInt16LE(20, 6); directory.writeUInt16LE(0x800, 8); directory.writeUInt16LE(33, 14); directory.writeUInt32LE(crc, 16); directory.writeUInt32LE(bytes.length, 20); directory.writeUInt32LE(bytes.length, 24); directory.writeUInt16LE(name.length, 28); directory.writeUInt32LE(offset, 42);
    locals.push(header, name, bytes); central.push(directory, name); offset += header.length + name.length + bytes.length;
  }
  const centralBytes = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(template.entries.length, 8); end.writeUInt16LE(template.entries.length, 10); end.writeUInt32LE(centralBytes.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBytes, end]);
}
