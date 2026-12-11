import {createRecruitingConsumer,commitRecruitingScan} from '../local/recruiting-sync.mjs';
import http from 'node:http';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {localApi} from '../local/router.mjs';
import {createSubmissionConsumer, submissionStatus} from '../local/submission-outbox.mjs';
import {runtimeOrigin} from '../local/runtime-paths.mjs';
import {openWorkspace, browseDirectories} from '../local/onboarding.mjs';

const workspace = await openWorkspace();
const origin = runtimeOrigin(), port = Number(new URL(origin).port);
const agentHeaders = {origin, 'content-type': 'application/json', 'oai-authenticated-user-id': 'local-owner', 'oai-authenticated-user-email': 'owner@example.test'};
const environment = () => ({DB: workspace.store, recruitingConsumer:recruiting, OWNER_EMAIL: 'owner@example.test', OPENAI_API_KEY: process.env.OPENAI_API_KEY, OPENAI_MODEL: process.env.OPENAI_MODEL, AGENT_RUNTIME: {appRoot: workspace.paths.appRoot, nodePath: process.execPath, runningInBackground: process.env.CAREER_HUB_SERVICE === 'launchd'}});
let submissions, recruiting, submissionTimer;
function startConsumer() {
  if (submissions || !workspace.store) return;
  submissions = createSubmissionConsumer({root: workspace.paths.dataRoot, save: async payload => {
    const r = await localApi(new Request(origin + '/api/applications/save', {method: 'POST', headers: agentHeaders, body: JSON.stringify(payload)}), environment());
    const p = await r.json(); if (!r.ok) throw Object.assign(Error(p.error || 'Submission save failed.'), {status: r.status}); return p;
  }, readApplication: async id => {
    const r = await localApi(new Request(origin + '/api/state', {headers: agentHeaders}), environment());
    if (!r.ok) throw Object.assign(Error('Submission readback failed.'), {status: r.status});
    return (await r.json()).snapshot.applications.find(a => a.id === id);
  }, onError: e => console.error('Submission sync:', e.message)});
  recruiting=createRecruitingConsumer({store:workspace.store,consume:p=>commitRecruitingScan(workspace.store,p,async e=>{const r=await localApi(new Request(origin+'/api/event',{method:'POST',headers:agentHeaders,body:JSON.stringify(e)}),environment());const saved=await r.json();if(!r.ok)throw Object.assign(Error(saved.error||'Recruiting save failed.'),{status:r.status});return saved;}),onError:e=>console.error('Recruiting sync:',e.status?e.message:'Temporary save failure')});
  const drain = () => {submissions.drain().catch(e => console.error('Submission sync:', e.message));recruiting.drain().catch(()=>{});};
  drain(); submissionTimer = setInterval(drain, 2000); submissionTimer.unref();
}
const server = http.createServer(async (incoming, outgoing) => {
  const json = (value, status = 200) => {outgoing.writeHead(status, {'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff'}); outgoing.end(JSON.stringify(value));};
  try {
    if (!['127.0.0.1:' + port, 'localhost:' + port].includes(incoming.headers.host)) {json({error: 'Invalid host'}, 403); return;}
    const requestOrigin = incoming.headers.origin;
    if (requestOrigin && ![origin, 'http://localhost:' + port].includes(requestOrigin) || !['GET', 'HEAD'].includes(incoming.method) && !requestOrigin) {json({error: 'Invalid request origin'}, 403); return;}
    const root = workspace.paths.dataRoot, store = workspace.store;
    const expectedDirectory = incoming.headers['x-career-hub-data-directory'];
    if (expectedDirectory && expectedDirectory !== encodeURIComponent(root)) {json({error: 'The agent selected a different user data directory. No operation was performed.'}, 409); return;}
    const url = new URL(incoming.url, origin);
    if (url.pathname === '/' && incoming.method === 'GET') {
      const html = await readFile(path.join(workspace.paths.appRoot, 'dist/local/index.html'));
      outgoing.writeHead(200, {'content-type': 'text/html;charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'"});
      outgoing.end(html); return;
    }
    if (url.pathname === '/api/onboarding' && incoming.method === 'GET') {json(await workspace.status()); return;}
    if (url.pathname === '/api/onboarding/directories' && incoming.method === 'GET') {json(await browseDirectories(url.searchParams.get('path'))); return;}
    if (url.pathname === '/api/health' && !store) {json({ok: false, onboardingRequired: true, appDirectory: workspace.paths.appRoot, userDataDirectory: root}, 503); return;}
    if (url.pathname === '/api/file' && incoming.method === 'GET' && store) {
      const relative = url.searchParams.get('path') || '';
      if (!/^(resumes|attachments|assignments|interview-prep|exports)\//.test(relative)) throw Object.assign(Error('File is outside material directories.'), {status: 403});
      const file = await store.safePath(relative), bytes = await readFile(file);
      outgoing.writeHead(200, {'content-type': 'application/octet-stream', 'content-disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(path.basename(relative)), 'x-content-type-options': 'nosniff', 'cache-control': 'no-store'});
      outgoing.end(bytes); return;
    }
    if (!url.pathname.startsWith('/api/') && url.pathname !== '/mcp') {json({error: 'Not found'}, 404); return;}
    const chunks = []; let size = 0;
    for await (const chunk of incoming) {size += chunk.length; if (size > 10_000_000) throw Object.assign(Error('Upload is too large.'), {status: 413}); chunks.push(chunk);}
    const headers = new Headers(incoming.headers);
    headers.set('oai-authenticated-user-id', 'local-owner'); headers.set('oai-authenticated-user-email', 'owner@example.test'); headers.set('origin', origin);
    if (!['GET', 'HEAD'].includes(incoming.method) && !headers.get('content-type')?.startsWith('application/json')) throw Object.assign(Error('JSON is required.'), {status: 415});
    const raw = Buffer.concat(chunks);
    if (url.pathname === '/api/onboarding/start' && incoming.method === 'POST') {
      let p; try {p = JSON.parse(raw.toString());} catch {json({error: 'Pass a valid setup request.'}, 400); return;}
      if (typeof p.dataDirectory !== 'string' || !path.isAbsolute(p.dataDirectory)) {json({error: 'Choose an absolute data folder path.'}, 400); return;}
      const status = await workspace.start(p.dataDirectory); startConsumer(); json(status); return;
    }
    if (!workspace.store) {json({error: 'Complete the data folder step in the welcome guide first.', onboardingRequired: true}, 503); return;}
    if (url.pathname === '/api/onboarding/remember' && incoming.method === 'POST') {await workspace.remember(); json({remembered: true}); return;}
    if (url.pathname === '/api/submission-outbox/flush' && incoming.method === 'POST') {
      const p = JSON.parse(raw.toString());
      if (typeof p.requestId !== 'string' || !p.requestId) throw Object.assign(Error('A queued requestId is required.'), {status: 400});
      await submissions.drain(); const receipt = await submissionStatus(root, p.requestId);
      if (!receipt) throw Object.assign(Error('Queued request not found.'), {status: 404});
      json(receipt.state === 'verified' ? {...receipt.result, sync: {verified: true, verifiedAt: receipt.verifiedAt}} : {error: receipt.reason || 'Submission queued; waiting for the service.', sync: receipt}, receipt.state === 'verified' ? 200 : receipt.state === 'needs_review' ? 409 : 503); return;
    }
    const req = new Request(origin + incoming.url, {method: incoming.method, headers, body: ['GET', 'HEAD'].includes(incoming.method) ? undefined : raw});
    const res = await localApi(req, environment());
    if (url.pathname === '/api/health' && res.ok) {json({...await res.json(), appDirectory: workspace.paths.appRoot, userDataDirectory: root, pid: process.pid, service: process.env.CAREER_HUB_SERVICE || 'foreground', submissionSync: await submissionStatus(root)}); return;}
    outgoing.writeHead(res.status, Object.fromEntries(res.headers)); outgoing.end(Buffer.from(await res.arrayBuffer()));
  } catch (e) {json({error: e.code === 'ENOENT' ? 'File not found.' : e.status ? e.message : 'The local request failed. No save has been confirmed.'}, e.status || 500);}
});
server.on('error', async e => {clearInterval(submissionTimer); await workspace.close(); console.error(e.code === 'EADDRINUSE' ? 'Career Hub port is in use. Reuse the running server or select another PORT.' : e.message); process.exitCode = 1;});
server.listen(port, '127.0.0.1', () => {console.log('Career Hub · local JSON\n' + origin + '\n' + (workspace.store ? 'Data: ' + workspace.paths.dataRoot : 'Open the webpage to set up your workspace.')); startConsumer();});
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {clearInterval(submissionTimer); server.close(async () => {await workspace.close(); process.exit(0);}); setTimeout(() => process.exit(1), 15000).unref();});
