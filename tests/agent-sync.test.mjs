import test from 'node:test';
import assert from 'node:assert/strict';
import {handleApi} from '../server/api.mjs';
import {localDb} from '../scripts/local-db.mjs';
import {startLiveSync} from '../src/live-sync.mjs';
import {sessionDatabase} from '../src/session-db.mjs';
const origin='https://career.test',email='owner@example.test';
async function call(env,path,data){const r=await handleApi(new Request(origin+path,{method:data===undefined?'GET':'POST',headers:{'oai-authenticated-user-id':'test-owner','oai-authenticated-user-email':email,origin,'content-type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)}),env);return {status:r.status,body:await r.json()};}
function payload(snapshot,overrides={}){return {syncId:'a'.repeat(64),expectedVersion:snapshot._version,complete:true,source:{...snapshot.source,sheet:'2026 fall',sha256:'1'.repeat(64)},applications:structuredClone(snapshot.applications),...overrides};}
test('agent MCP sync, persisted backend, and actual frontend refresh module share one revision',async()=>{
 const env={DB:localDb(),OWNER_EMAIL:email};const before=(await call(env,'/api/state')).body;
 let displayed=before,interval;const statuses=[];
 const watcher=startLiveSync({readManifest:async()=>(await call(env,'/api/revision')).body,refresh:async()=>{displayed=(await call(env,'/api/state')).body;},onStatus:s=>statuses.push(s),schedule:fn=>{interval=fn;return 1;},cancel:()=>{},isVisible:()=>true});
 await new Promise(r=>setImmediate(r));
 const p=payload(before.snapshot);p.applications[0].rawStatus='interview_requested';p.applications.push({...p.applications[0],id:'synthetic-confirmed-job',label:'Synthetic Example — AI Engineer',rawStatus:'submitted',sourceRow:9999});
 const rpc=await call(env,'/mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'sync_confirmed_tracker',arguments:p}});
 assert.equal(rpc.status,200);assert.ok(!rpc.body.result.isError);const receipt=JSON.parse(rpc.body.result.content[0].text);assert.equal(receipt.newApplications,1);assert.equal(receipt.statusChanges,1);assert.equal(receipt.revision,1);
 await interval();assert.equal(displayed.snapshot.applications.length,9);assert.equal(displayed.snapshot.applications[0].rawStatus,'interview_requested');assert.equal(displayed.connections.lastSync.syncId,p.syncId);assert.equal(statuses.at(-1).state,'connected');watcher.stop();
});
test('retrying the same source is idempotent and a reused sync ID cannot change its payload',async()=>{
 const env={DB:localDb(),OWNER_EMAIL:email};const p=payload((await call(env,'/api/state')).body.snapshot);
 assert.equal((await call(env,'/api/sync',p)).status,200);const retry=await call(env,'/api/sync',p);assert.equal(retry.body.duplicate,true);assert.equal(retry.body.revision,1);
 p.applications[0].rawStatus='rejected';assert.equal((await call(env,'/api/sync',p)).status,409);
});
test('stale, partial, wrong-source, older-version, and missing-row syncs are rejected without losing data',async()=>{
 const env={DB:localDb(),OWNER_EMAIL:email};const snapshot=(await call(env,'/api/state')).body.snapshot;const p=payload(snapshot);
 assert.equal((await call(env,'/api/sync',{...p,complete:false})).status,400);
 assert.equal((await call(env,'/api/sync',{...p,source:{...p.source,libraryFileId:'another-workbook'}})).status,409);
 assert.equal((await call(env,'/api/sync',{...p,source:{...p.source,version:'0'}})).status,409);
 assert.equal((await call(env,'/api/sync',{...p,applications:p.applications.slice(1)})).status,409);
 assert.equal((await call(env,'/api/sync',p)).status,200);
 assert.equal((await call(env,'/api/sync',{...p,syncId:'b'.repeat(64)})).status,409);
 assert.equal((await call(env,'/api/state')).body.snapshot.applications.length,8);
});
test('synchronization preserves saved context, practice, and raw manual statuses',async()=>{
 const env={DB:localDb(),OWNER_EMAIL:email};const initial=(await call(env,'/api/state')).body.snapshot,a=initial.applications[0];
 await call(env,'/api/context',{applicationId:a.id,expectedVersion:0,notes:'Keep this note'});
 await call(env,'/api/session/start',{id:'persisted-practice-test',applicationId:a.id,engine:'guided'});
 const p=payload(initial);await call(env,'/api/sync',p);const state=(await call(env,'/api/state')).body;
 assert.equal(state.contexts[0].notes,'Keep this note');assert.equal(state.sessions[0].id,'persisted-practice-test');assert.equal(state.snapshot.applications.find(x=>x.id===initial.applications.find(x=>x.rawStatus==='submtited').id).rawStatus,'submtited');
});
test('network failure retains the frontend data and visible refresh recovers',async()=>{
 let fail=false,token='1',displayed=1,interval;const events=[];
 const watcher=startLiveSync({readManifest:async()=>{if(fail)throw Error('Network unavailable');return {token};},refresh:async()=>{displayed=Number(token);},onStatus:s=>events.push(s),schedule:f=>{interval=f;return 1;},cancel:()=>{}});
 await new Promise(r=>setImmediate(r));fail=true;token='2';await interval();assert.equal(displayed,1);assert.equal(events.at(-1).state,'error');fail=false;await watcher.check();assert.equal(displayed,2);assert.equal(events.at(-1).state,'connected');watcher.stop();
});
test('private service access is disabled by default and shares the owner workspace when explicitly enabled',async()=>{
 const env={DB:localDb(),OWNER_EMAIL:email};const make=(path,data)=>new Request(origin+path,{method:data?'POST':'GET',headers:{'content-type':'application/json'},body:data?JSON.stringify(data):undefined});
 assert.equal((await handleApi(make('/api/agent/workspace'),env)).status,403);
 const privateEnv={...env,PRIVATE_AGENT_SYNC:'enabled'};
 const state=await (await handleApi(make('/api/agent/workspace'),privateEnv)).json();const p=payload(state.snapshot);
 const saved=await handleApi(make('/api/agent/sync',p),privateEnv);assert.equal(saved.status,200);
 const browserState=(await call(env,'/api/state')).body;assert.equal(browserState.snapshot.lastSync.id,p.syncId);
 assert.equal((await handleApi(new Request(origin+'/api/agent/workspace',{headers:{'oai-authenticated-user-id':'another-user','oai-authenticated-user-email':'another@example.com'}}),privateEnv)).status,403);
});
