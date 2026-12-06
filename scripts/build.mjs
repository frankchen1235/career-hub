import {build} from 'esbuild';
import {readFile, mkdir, writeFile, copyFile} from 'node:fs/promises';
import {pathToFileURL, fileURLToPath} from 'node:url';
import path from 'node:path';
import React from 'react';
import {renderToString} from 'react-dom/server';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
await mkdir('dist/local', {recursive: true});
await mkdir('outputs', {recursive: true});
// Keep the distribution's project and dependency terms beside generated files.
for (const dir of ['dist/local', 'outputs']) {
  for (const name of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) await copyFile(name, path.join(dir, name));
}
const css = await readFile('src/styles.css', 'utf8');
const safeScript = s => s.replace(/<\/script/gi, '<\\/script').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const frame = (body, scripts, title, demo = false) => '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + '</title><meta name="description" content="Career Hub: a local job-search workspace with AI agent integration."><style>' + css + '</style></head><body>' + (demo ? '<aside style="padding:12px;background:#fff2cc;color:#513f00;text-align:center;font-family:system-ui">Synthetic demo — every application and recruiting event on this page is fictional.</aside>' : '') + '<div id="root">' + body + '</div><noscript>Enable JavaScript to use the interactive workspace.</noscript>' + scripts + '</body></html>';
const options = {bundle: true, write: false, minify: true, format: 'iife', target: ['es2020'], jsx: 'automatic', define: {'process.env.NODE_ENV': '"production"'}};
const client = await build({...options, entryPoints: ['src/main.jsx']});
await writeFile('dist/local/index.html', frame('<main class="boot"><h1>Career Hub</h1><p>Opening your local workspace…</p></main>', '<script>' + safeScript(client.outputFiles[0].text) + '</script>', 'Career Hub'));

// Only explicit, fictional fixtures may be embedded in the standalone preview.
const snapshot = JSON.parse(await readFile('examples/demo-snapshot.json', 'utf8'));
const events = JSON.parse(await readFile('examples/demo-events.json', 'utf8'));
if (snapshot.source.kind !== 'synthetic_demo' || snapshot.applications.some(a => !a.id.startsWith('demo-')) || events.some(e => !e.id.startsWith('demo-'))) throw Error('Only synthetic demo fixtures can be bundled.');
const render = await build({entryPoints: ['src/main.jsx'], bundle: true, write: false, format: 'esm', platform: 'node', packages: 'external', target: 'node24', jsx: 'automatic'});
await writeFile('outputs/render-app.mjs', render.outputFiles[0].text);
const {App} = await import(pathToFileURL(path.join(root, 'outputs/render-app.mjs')).href + '?t=' + Date.now());
const initialData = {snapshot: {...snapshot, _version: 0}, events, sessions: [], contexts: [], connections: {database: false, offline: true, initializing: true, storage: 'initializing', ai: false, model: null, excel: 'demo', gmail: 'agent_bridge'}, user: {email: 'owner@example.test'}};
const rendered = renderToString(React.createElement(App, {initialData}));
const offline = await build({...options, entryPoints: ['src/offline-entry.mjs']});
const bootstrap = 'window.__CAREER_BOOTSTRAP__=' + JSON.stringify(initialData).replace(/</g, '\\u003c') + ';';
await writeFile('outputs/CareerHub.html', frame(rendered, '<script>' + safeScript(bootstrap) + '</script><script>' + safeScript(offline.outputFiles[0].text) + '</script>', 'Career Hub — Synthetic demo', true));
console.log('Built Career Hub locally. Standalone fictional demo: outputs/CareerHub.html');
