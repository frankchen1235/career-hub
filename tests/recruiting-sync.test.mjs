import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,readdir,symlink,mkdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {JsonStore} from '../local/json-store.mjs';
import {localApi} from '../local/router.mjs';
import {handleApi} from '../server/api.mjs';
import {configureRecruitingSync,recruitingSyncStatus,enqueueRecruitingScan,commitRecruitingScan,createRecruitingConsumer} from '../local/recruiting-sync.mjs';
import {scanQuery,scanPlan,mailboxSyncView} from '../shared/recruiting-sync.mjs';

const origin='http://127.0.0.1:5174',campaign='Demo fall',baseline='2026-12-01T00:00:00.000Z';
async function setup(t){
  const root=await mkdtemp(path.join(os.tmpdir(),'career-mail-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const store=new JsonStore(root);
  await store.initialize({snapshot:{applications:[{id:'demo-app',company:'Example Systems',role:'Engineer',label:'Example Systems — Engineer',sheet:campaign,rawStatus:'submitted'},{id:'demo-other',company:'Example Research',role:'Scientist',label:'Example Research — Scientist',sheet:'Demo spring',rawStatus:'submitted'}],workspaceSettings:{schemaVersion:1,_version:0,workspaceName:'Demo',region:'',timeZone:'Asia/Tokyo',campaigns:[campaign,'Demo spring'],activeCampaign:campaign},source:{name:'Synthetic mailbox fixture'}}});
  return {DB:store,OWNER_EMAIL:'owner@example.test',root};
}
async function call(env,route,p,headers={}){
  const response=await localApi(new Request(origin+route,{method:p===undefined?'GET':'POST',headers:{origin,'content-type':'application/json','oai-authenticated-user-id':'demo-owner','oai-authenticated-user-email':'owner@example.test',...headers},body:p===undefined?undefined:JSON.stringify(p)}),env);
  return {status:response.status,body:await response.json()};
}
async function rpc(env,name,args={}){const response=await call(env,'/mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}});const result=response.body.result;let value;try{value=JSON.parse(result.content[0].text);}catch{value={error:result?.content[0].text};}return {status:response.status,isError:result?.isError,value};}
const configure=env=>configureRecruitingSync(env.DB,{requestId:'demo-mail-config',campaign,baseline,expectedVersion:0});
const event=(messageId='demo-message',extra={})=>({id:'gmail:'+messageId,messageId,company:'Example Systems',role:'Engineer',subject:'Demo recruiting update',excerpt:'Synthetic assessment invitation.',receivedAt:'2026-12-01T12:00:00Z',format:'assessment',state:'invited',matchState:'linked',applicationId:'demo-app',...extra});
function scan(id='demo-mail-window',from=baseline,through='2026-12-02T00:00:00.000Z',events=[]){return {requestId:id,campaign,scanFrom:from,scanThrough:through,allPagesComplete:true,scannedMessages:events.length+3,query:scanQuery(from,through),events};}
const persist=env=>async e=>{const r=await call(env,'/api/event',e);if(r.status!==200)throw Object.assign(Error(r.body.error),{status:r.status});return r.body;};

test('MCP advertises schemas, requires configuration, and serves the mailbox workflow',async t=>{
  const env=await setup(t),list=await call(env,'/mcp',{jsonrpc:'2.0',id:1,method:'tools/list'});
  for(const name of ['get_recruiting_sync_status','configure_recruiting_sync','submit_recruiting_scan','retry_recruiting_scan'])assert.ok(list.body.result.tools.some(tool=>tool.name===name));
  const status=(await rpc(env,'get_recruiting_sync_status')).value;assert.equal(status.state,'setup');assert.equal(status.baseline,undefined);
  assert.equal((await rpc(env,'submit_recruiting_scan',scan())).isError,true);
  assert.match((await rpc(env,'get_agent_workflow',{section:'mailbox'})).value.text,/Exhaust \*\*all\*\* pagination/);
  assert.equal((await rpc(env,'configure_recruiting_sync',{requestId:'demo-config-via-mcp',campaign,baseline,expectedVersion:0})).value.baseline,baseline);
});
test('a complete zero-relevant scan verifies durable coverage and survives restart',async t=>{
  const env=await setup(t);await configure(env);
  const p=scan(),saved=(await rpc(env,'submit_recruiting_scan',p)).value;
  assert.equal(saved.state,'verified');assert.equal(saved.confirmedSaved,true);assert.equal(saved.result.checkedThrough,p.scanThrough);assert.equal(saved.result.scannedMessages,3);
  const restarted=new JsonStore(env.root),receipt=await recruitingSyncStatus(restarted,{requestId:p.requestId});assert.deepEqual(receipt,saved);
  const status=await recruitingSyncStatus(restarted,{campaign});assert.equal(status.checkedThrough,p.scanThrough);assert.equal(status.coverageFrom,baseline);assert.equal(status.pending,0);
  assert.equal((await restarted.listDocs('workspace-owner','event')).length,0);
});
test('checkpoint, baseline and matching are isolated across campaigns',async t=>{
  const env=await setup(t);await configure(env);
  await configureRecruitingSync(env.DB,{requestId:'demo-config-spring',campaign:'Demo spring',baseline,expectedVersion:0});
  const bad=scan('demo-cross-campaign',baseline,'2026-12-02T00:00:00Z',[event('demo-cross',{applicationId:'demo-other'})]);
  const receipt=(await rpc(env,'submit_recruiting_scan',bad)).value;assert.equal(receipt.state,'needs_review');assert.equal(receipt.confirmedSaved,false);
  assert.equal((await recruitingSyncStatus(env.DB,{campaign})).checkedThrough,undefined);assert.equal((await env.DB.listDocs('workspace-owner','event')).length,0);
  await rpc(env,'submit_recruiting_scan',scan());assert.equal((await recruitingSyncStatus(env.DB,{campaign:'Demo spring'})).checkedThrough,undefined);
  await assert.rejects(()=>configureRecruitingSync(env.DB,{requestId:'demo-change-baseline',campaign,baseline:'2026-11-01T00:00:00Z',expectedVersion:1}),{status:409});
});
test('48-hour overlap and contiguous multi-window planning use verified coverage, not last run or newest mail',()=>{
  const status={baseline,checkedThrough:'2026-12-05T00:00:00Z',lastSuccessAt:'2026-12-11T00:00:00Z'};
  const plan=scanPlan(status,'2026-12-21T00:00:00Z');assert.equal(plan.windows[0].scanFrom,'2026-12-03T00:00:00.000Z');
  assert.equal(plan.windows.at(-1).scanThrough,'2026-12-21T00:00:00.000Z');for(let i=1;i<plan.windows.length;i++)assert.equal(plan.windows[i].scanFrom,plan.windows[i-1].scanThrough);
  assert.equal(scanPlan({baseline},'2026-12-02T00:00:00Z').windows[0].scanFrom,baseline);
  assert.equal(mailboxSyncView(status,Date.parse('2026-12-11T00:01:00Z')).state,'behind');
  assert.equal(scanPlan({baseline},'2040-01-01T00:00:00Z').moreRemaining,true);
});
test('gaps reject before any event write and a later valid catch-up does not overwrite the conflict',async t=>{
  const env=await setup(t);await configure(env);
  const p=scan('demo-gap-window','2026-12-02T00:00:00Z','2026-12-03T00:00:00Z',[event('demo-gap',{receivedAt:'2026-12-02T12:00:00Z'})]);
  assert.equal((await rpc(env,'submit_recruiting_scan',p)).value.state,'needs_review');assert.equal((await env.DB.listDocs('workspace-owner','event')).length,0);
  assert.equal((await rpc(env,'submit_recruiting_scan',scan())).value.state,'verified');
  assert.equal((await rpc(env,'retry_recruiting_scan',{requestId:p.requestId})).value.state,'needs_review');
  assert.equal((await recruitingSyncStatus(env.DB,{campaign})).checkedThrough,'2026-12-02T00:00:00.000Z');
});
test('partial saves remain pending, preserve coverage and recover using the original immutable ID',async t=>{
  const env=await setup(t);await configure(env);let fail=true;
  env.recruitingConsumer=createRecruitingConsumer({store:env.DB,consume:p=>commitRecruitingScan(env.DB,p,async e=>{if(e.messageId==='demo-second'&&fail)throw Object.assign(Error('Temporary fixture outage'),{status:503});return persist(env)(e);})});
  const p=scan('demo-partial-window',baseline,'2026-12-02T00:00:00Z',[event('demo-first'),event('demo-second')]);
  const first=(await rpc(env,'submit_recruiting_scan',p)).value;assert.equal(first.state,'pending');assert.equal(first.confirmedSaved,false);assert.equal((await recruitingSyncStatus(env.DB,{campaign})).checkedThrough,undefined);assert.equal((await env.DB.listDocs('workspace-owner','event')).length,1);
  fail=false;const retried=(await rpc(env,'retry_recruiting_scan',{requestId:p.requestId})).value;assert.equal(retried.state,'verified');assert.equal(retried.confirmedSaved,true);assert.equal((await env.DB.listDocs('workspace-owner','event')).length,2);
  assert.deepEqual(retried.result.preservedIds,['gmail:demo-first']);
});

test('retry finishes an interrupted take-home brief even when its message was already saved',async t=>{
  const env=await setup(t);await configure(env);let interrupted=true;
  env.recruitingConsumer=createRecruitingConsumer({store:env.DB,consume:p=>commitRecruitingScan(env.DB,p,async e=>{
    if(interrupted){
      // Simulate the process stopping after the ordinary event save and before
      // the local router has created its lazy assignment brief.
      const r=await handleApi(new Request(origin+'/api/event',{method:'POST',headers:{origin,'content-type':'application/json','oai-authenticated-user-id':'demo-owner','oai-authenticated-user-email':'owner@example.test'},body:JSON.stringify(e)}),env);assert.equal(r.status,200);
      throw Object.assign(Error('Synthetic interruption before brief creation'),{status:503});
    }
    return persist(env)(e);
  })});
  const p=scan('demo-interrupted-brief',baseline,'2026-12-02T00:00:00Z',[event('demo-take-home',{assessmentType:'take_home',excerpt:'Build a fictional small project.',dueAt:'2026-12-06T17:00:00-08:00'})]);
  assert.equal((await rpc(env,'submit_recruiting_scan',p)).value.state,'pending');assert.equal((await env.DB.read()).applications.applications[0].assignments.length,0);
  interrupted=false;assert.equal((await rpc(env,'retry_recruiting_scan',{requestId:p.requestId})).value.state,'verified');
  const tasks=(await env.DB.read()).applications.applications[0].assignments;assert.equal(tasks.length,1);assert.equal(tasks[0].dueAt,'2026-12-07T01:00:00.000Z');
});
test('immutable request IDs ignore object order but reject changed data and unknown retries are not success',async t=>{
  const env=await setup(t);await configure(env);const p=scan();await enqueueRecruitingScan(env.DB,p);
  assert.equal((await enqueueRecruitingScan(env.DB,Object.fromEntries(Object.entries(p).reverse()))).duplicate,true);
  await assert.rejects(()=>enqueueRecruitingScan(env.DB,{...p,scannedMessages:99}),{status:409});
  assert.equal((await rpc(env,'retry_recruiting_scan',{requestId:'demo-never-queued'})).value.state,'not_found');
  const saved=(await rpc(env,'retry_recruiting_scan',{requestId:p.requestId})).value;
  assert.deepEqual((await rpc(env,'retry_recruiting_scan',{requestId:p.requestId})).value,saved);
});
test('user corrections survive overlapping scans, while conflicting employer/role binding requires review',async t=>{
  const env=await setup(t);await configure(env);const original=event();let r=await call(env,'/api/event',original);assert.equal(r.status,200);
  r=await call(env,'/api/event',{...original,expectedVersion:r.body._version,reason:'User correction',format:'other',state:'received'});assert.equal(r.status,200);
  assert.equal((await rpc(env,'submit_recruiting_scan',scan('demo-overlap',baseline,'2026-12-02T00:00:00Z',[original]))).value.state,'verified');
  const saved=await env.DB.getDoc('workspace-owner','event',original.id);assert.equal(saved.reason,'User correction');assert.equal(saved.format,'other');
  const wrong=event('demo-wrong-role',{role:'Data Scientist'});assert.equal((await rpc(env,'submit_recruiting_scan',scan('demo-mismatch',baseline,'2026-12-02T00:00:00Z',[wrong]))).value.state,'needs_review');
  assert.equal(await env.DB.getDoc('workspace-owner','event',wrong.id),null);
});
test('incomplete pagination, extra fields, private links, malformed dates and excluded-folder queries never enter the queue',async t=>{
  const env=await setup(t);await configure(env);const p=scan('demo-invalid-window',baseline,'2026-12-02T00:00:00Z',[event()]);
  const invalid=[{...p,allPagesComplete:false},{...p,query:p.query+' -in:spam'},{...p,scannedMessages:0},{...p,body:'Full email body'},...[
    {body:'Full email body'},{excerpt:'Join https://example.test/private/token'},{receivedAt:'2026-12-01T12:00:00'},{id:'wrong-id'},{matchState:'review'},{dueAt:'2026-12-10'},{stage:'phone_screen'}
  ].map(change=>({...p,events:[{...p.events[0],...change}]}))];
  for(const input of invalid)assert.equal((await rpc(env,'submit_recruiting_scan',input)).isError,true);
  assert.deepEqual(await readdir(path.join(env.root,'.local')).catch(()=>[]),[]);
  assert.equal((await recruitingSyncStatus(env.DB,{campaign})).checkedThrough,undefined);
});
test('status and submit reject unauthorized or cross-origin access without modifying coverage',async t=>{
  const env=await setup(t);await configure(env);
  assert.equal((await call(env,'/api/recruiting/submit',scan(),{origin:'https://evil.example.test'})).status,403);
  const req=new Request(origin+'/api/recruiting/status');assert.equal((await localApi(req,env)).status,401);
  assert.equal((await call(env,'/api/recruiting/submit',scan(),{'oai-authenticated-user-email':'other@example.test'})).status,401);
  assert.equal((await recruitingSyncStatus(env.DB,{campaign})).checkedThrough,undefined);
});
test('status refresh manifests are stable and change when queued or verified state changes',async t=>{
  const env=await setup(t);await configure(env);
  const first=(await call(env,'/api/revision')).body.token;assert.equal((await call(env,'/api/revision')).body.token,first);
  await enqueueRecruitingScan(env.DB,scan());const pending=(await call(env,'/api/revision')).body.token;assert.notEqual(pending,first);
  await rpc(env,'retry_recruiting_scan',{requestId:'demo-mail-window'});assert.notEqual((await call(env,'/api/revision')).body.token,pending);
});
test('queue paths reject symbolic-link redirection',async t=>{
  const env=await setup(t);await configure(env);const outside=await mkdtemp(path.join(os.tmpdir(),'career-mail-outside-'));t.after(()=>rm(outside,{recursive:true,force:true}));
  await mkdir(path.join(env.root,'.local'),{recursive:true});await symlink(outside,path.join(env.root,'.local','recruiting-sync'));
  await assert.rejects(()=>enqueueRecruitingScan(env.DB,scan()),{status:400});assert.deepEqual(await readdir(outside),[]);
});
