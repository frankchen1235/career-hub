import http from 'node:http';
import path from 'node:path';
import {readFile, access} from 'node:fs/promises';
import {JsonStore} from '../local/json-store.mjs';
import {localApi} from '../local/router.mjs';
import {createSubmissionConsumer, submissionStatus} from '../local/submission-outbox.mjs';
import {resolveRuntimePaths, ensureDataRoot, runtimeOrigin} from '../local/runtime-paths.mjs';
import {acquireRuntimeLease} from '../local/runtime-lease.mjs';
const paths=resolveRuntimePaths();
const {appRoot, dataRoot:root}=paths;
const origin=runtimeOrigin(), port=Number(new URL(origin).port);
const store=new JsonStore(root);
try {await access(path.join(paths.recordsDirectory,'applications.json'));} catch (e) {
 if(e.code!=='ENOENT')throw e;
 console.error('Local data is not initialized. Run npm run init for a new workspace, or npm run data:migrate for data from this older product copy. No data directory was created.');process.exit(1);
}
await ensureDataRoot(paths);
const releaseLease=await acquireRuntimeLease(root);
try {await store.read();} catch (e) {await releaseLease();console.error(e.message+' Run npm run init for a new workspace, or npm run data:migrate for data from this older product copy.');process.exit(1);}
const env={DB:store,OWNER_EMAIL:'owner@example.test',OPENAI_API_KEY:process.env.OPENAI_API_KEY,OPENAI_MODEL:process.env.OPENAI_MODEL};
const agentHeaders={origin,'content-type':'application/json','oai-authenticated-user-id':'local-owner','oai-authenticated-user-email':'owner@example.test'};
const submissions=createSubmissionConsumer({root,save:async payload=>{
 const r=await localApi(new Request(origin+'/api/applications/save',{method:'POST',headers:agentHeaders,body:JSON.stringify(payload)}),env);const p=await r.json();if(!r.ok)throw Object.assign(Error(p.error||'Submission save failed.'),{status:r.status});return p;
},readApplication:async id=>{
 const r=await localApi(new Request(origin+'/api/state',{headers:agentHeaders}),env);if(!r.ok)throw Object.assign(Error('Submission readback failed.'),{status:r.status});return (await r.json()).snapshot.applications.find(a=>a.id===id);
},onError:e=>console.error('Submission sync:',e.message)});
let submissionTimer;
const server=http.createServer(async(incoming,outgoing)=>{try{
 if(!['127.0.0.1:'+port,'localhost:'+port].includes(incoming.headers.host)){outgoing.writeHead(403);outgoing.end('Invalid host');return;}
 const requestOrigin=incoming.headers.origin;if(requestOrigin&&![origin,'http://localhost:'+port].includes(requestOrigin)||(!['GET','HEAD'].includes(incoming.method)&&!requestOrigin)){outgoing.writeHead(403);outgoing.end('Invalid request origin');return;}
 const expectedDirectory=incoming.headers['x-career-hub-data-directory'];if(expectedDirectory&&expectedDirectory!==encodeURIComponent(root)){outgoing.writeHead(409,{'content-type':'application/json'});outgoing.end(JSON.stringify({error:'The agent selected a different user data directory. No operation was performed.'}));return;}
 const url=new URL(incoming.url,origin);if(url.pathname==='/'){const html=await readFile(path.join(appRoot,'dist','local','index.html'));outgoing.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'same-origin','content-security-policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'"});outgoing.end(html);return;}
 if(url.pathname==='/api/file'&&incoming.method==='GET'){const relative=url.searchParams.get('path')||'';if(!/^(resumes|attachments|assignments|interview-prep|exports)\//.test(relative))throw Object.assign(Error('File is outside material directories.'),{status:403});const file=await store.safePath(relative);const bytes=await readFile(file);outgoing.writeHead(200,{'content-type':'application/octet-stream','content-disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(path.basename(relative)),'x-content-type-options':'nosniff','cache-control':'no-store'});outgoing.end(bytes);return;}
 if(!url.pathname.startsWith('/api/')&&url.pathname!=='/mcp'){outgoing.writeHead(404);outgoing.end('Not found');return;}
 const chunks=[];let size=0;for await(const chunk of incoming){size+=chunk.length;if(size>10_000_000)throw Object.assign(Error('Upload is too large.'),{status:413});chunks.push(chunk);}const headers=new Headers(incoming.headers);headers.set('oai-authenticated-user-id','local-owner');headers.set('oai-authenticated-user-email','owner@example.test');headers.set('origin',origin);if(!['GET','HEAD'].includes(incoming.method)&&!headers.get('content-type')?.startsWith('application/json'))throw Object.assign(Error('JSON is required.'),{status:415});
 if(url.pathname==='/api/submission-outbox/flush'&&incoming.method==='POST'){
  const p=JSON.parse(Buffer.concat(chunks).toString());if(typeof p.requestId!=='string'||!p.requestId)throw Object.assign(Error('A queued requestId is required.'),{status:400});
  await submissions.drain();const receipt=await submissionStatus(root,p.requestId);if(!receipt)throw Object.assign(Error('Queued request not found.'),{status:404});
  outgoing.writeHead(receipt.state==='verified'?200:receipt.state==='needs_review'?409:503,{'content-type':'application/json','cache-control':'no-store'});
  outgoing.end(JSON.stringify(receipt.state==='verified'?{...receipt.result,sync:{verified:true,verifiedAt:receipt.verifiedAt}}:{error:receipt.reason||'Submission queued; waiting for the service.',sync:receipt}));return;
 }
 const req=new Request(origin+incoming.url,{method:incoming.method,headers,body:['GET','HEAD'].includes(incoming.method)?undefined:Buffer.concat(chunks)});const res=await localApi(req,env);
 if(url.pathname==='/api/health'&&res.ok){const p=await res.json();outgoing.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});outgoing.end(JSON.stringify({...p,appDirectory:appRoot,userDataDirectory:root,pid:process.pid,service:process.env.CAREER_HUB_SERVICE||'foreground',submissionSync:await submissionStatus(root)}));return;}
 outgoing.writeHead(res.status,Object.fromEntries(res.headers));outgoing.end(Buffer.from(await res.arrayBuffer()));
 }catch(e){outgoing.writeHead(e.status||500,{'content-type':'application/json','cache-control':'no-store'});outgoing.end(JSON.stringify({error:e.code==='ENOENT'?'File not found.':e.status?e.message:'The local request failed. No save has been confirmed.'}));}});
server.on('error',async e=>{await releaseLease();console.error(e.code==='EADDRINUSE'?'Career Hub port is in use. Reuse the running server or select another PORT.':e.message);process.exitCode=1;});
server.listen(port,'127.0.0.1',()=>{console.log('Career Hub · local JSON\n'+origin+'\nData: '+store.dataDir);submissions.drain().catch(e=>console.error('Submission sync:',e.message));submissionTimer=setInterval(()=>submissions.drain().catch(e=>console.error('Submission sync:',e.message)),2000);submissionTimer.unref();});
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{clearInterval(submissionTimer);server.close(async()=>{await releaseLease();process.exit(0);});setTimeout(()=>process.exit(1),15000).unref();});
