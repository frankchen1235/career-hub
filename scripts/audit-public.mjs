import {readdir, readFile, lstat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const ignored = new Set(['.git', 'node_modules', '.local', 'data', 'resumes', 'attachments', 'assignments', 'interview-prep', 'exports', 'backups', 'logs', 'work', 'agent', '.cache', '__pycache__']);
const textExtensions = new Set(['.md', '.json', '.mjs', '.js', '.jsx', '.ts', '.tsx', '.css', '.py', '.sql', '.command', '.html', '.yml', '.yaml']);
const patterns = [
  ['personal-home-path', /\/Users\/(?!example(?:\/|\b))[A-Za-z0-9_.-]+/],
  ['library-file-identifier', /libfile_[a-f0-9]{32}/i],
  ['secret-like-api-key', /\bsk-[A-Za-z0-9_-]{20,}/],
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
];
export async function auditPublicTree(root) {
  root = path.resolve(root);
  const result = {filesChecked: 0, generatedFilesChecked: 0, violations: []};
  async function walk(dir) {
    for (const item of await readdir(dir, {withFileTypes: true})) {
      if (ignored.has(item.name)) continue;
      const file = path.join(dir, item.name), rel = path.relative(root, file);
      const stat = await lstat(file);
      if (stat.isSymbolicLink()) {result.violations.push({file: rel, rule: 'unexpected-symlink'}); continue;}
      if (item.isDirectory()) {await walk(file); continue;}
      if (!textExtensions.has(path.extname(item.name)) && !['.gitignore', 'LICENSE'].includes(item.name)) continue;
      const text = await readFile(file, 'utf8');
      result.filesChecked++;
      if (/^(outputs|dist)\//.test(rel)) result.generatedFilesChecked++;
      for (const [rule, regex] of patterns) if (regex.test(text)) result.violations.push({file: rel, rule});
      // Preserve the exact upstream license attribution, without exempting the
      // rest of the notices document or permitting candidate contact details.
      const emailSource = ['THIRD_PARTY_NOTICES.md', 'outputs/THIRD_PARTY_NOTICES.md', 'dist/local/THIRD_PARTY_NOTICES.md'].includes(rel)
        ? text.split('\n').filter(line => createHash('sha256').update(line).digest('hex') !== 'e5284b0f51898ba224929ce2cc66e6575809e5e39e669afeb483cad02a682b10').join('\n')
        : text;
      const emailText = emailSource.replace(/%40/gi, '@').replace(/%2e/gi, '.');
      const emails = emailText.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [];
      if (emails.some(email => !/@(?:[A-Za-z0-9.-]+\.)?example\.(?:test|com|org|net|invalid)$/i.test(email))) result.violations.push({file: rel, rule: 'non-example-email'});
    }
  }
  await walk(root);
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], {cwd: root, encoding: 'utf8'});
  if (top.status === 0 && path.resolve(top.stdout.trim()) === root) {
    const tracked = spawnSync('git', ['ls-files', '-z'], {cwd: root, encoding: 'utf8'});
    for (const file of (tracked.stdout || '').split('\0').filter(Boolean)) if (/^(data|resumes|attachments|assignments|interview-prep|exports|backups|logs|work|agent|\.local|node_modules|dist|outputs)\//.test(file)) result.violations.push({file, rule: 'tracked-runtime-data'});
  }
  return result;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const result = await auditPublicTree(root);
  console.log(JSON.stringify(result, null, 2));
  if (result.violations.length) process.exitCode = 1;
}
