import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {APPLICATION_CHANNELS,applicationChannel,channelFromSource} from '../shared/application-channels.mjs';
import {analyzeApplications,conversionGroups} from '../server/analytics.mjs';
import {JsonStore} from '../local/json-store.mjs';
import {saveApplication,previewImport,commitImport} from '../local/operations.mjs';

test('mainstream job platforms normalize independently of ATS, actor and posting URL',()=>{
  for(const [source,channel] of [['LinkedIn Easy Apply','linkedin'],['Linked In','linkedin'],['https://app.joinhandshake.com/jobs/demo','handshake'],['Indeed','indeed'],['Glassdoor','glassdoor'],['AngelList','wellfound'],['Zip Recruiter','ziprecruiter'],['Company website','company'],['内推','referral'],['Recruiter','recruiter'],['LinkedIn / Indeed','other'],['Campus fair','other']])assert.equal(channelFromSource(source),channel);
  for(const source of ['', 'Manual','agent','ATS','Greenhouse','Workday'])assert.equal(applicationChannel({source,url:'https://example.test/jobs/demo'}),'unknown');
  assert.equal(applicationChannel({source:'LinkedIn',channel:'indeed'}),'indeed');assert.equal(applicationChannel({source:'LinkedIn',channel:'unknown'}),'unknown');
  assert.equal(new Set(APPLICATION_CHANNELS.map(([key])=>key)).size,APPLICATION_CHANNELS.length);
});
test('channel conversion uses eligible unique applications and retains closed milestones',()=>{
  const apps=[{id:'demo-linkedin',source:'LinkedIn',rawStatus:'oa_completed'},{id:'demo-linked-closed',source:'LinkedIn',rawStatus:'rejected'},{id:'demo-indeed',source:'Indeed',rawStatus:'submitted'},{id:'demo-pending',source:'Indeed',submissionState:'needs_manual'},{id:'demo-unknown',source:'ATS',rawStatus:'submitted'}].map(a=>({label:'Example Engineer',...a}));
  const analysis=analyzeApplications(apps,[],[],{'demo-linked-closed':{oaInvited:true,phoneScreen:true,interview:true}}),groups=conversionGroups(analysis.rows,'channel');
  const linkedin=groups.find(g=>g.name==='LinkedIn');assert.equal(linkedin.n,2);assert.equal(linkedin.oaInvited,2);assert.equal(linkedin.oaCompletedRate,0.5);assert.equal(linkedin.interviewRate,0.5);
  assert.equal(groups.find(g=>g.name==='Indeed').n,1);assert.equal(groups.find(g=>g.name==='Unknown').n,1);assert.equal(analysis.excluded,1);
});
test('channel corrections persist without changing source, campaign, identity or resume provenance; imports preserve them',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'career-channel-'));t.after(()=>rm(root,{recursive:true,force:true}));const store=new JsonStore(root);
  await store.initialize({snapshot:{source:{name:'Synthetic fixture'},applications:[{id:'demo-app',label:'Example Systems — Engineer',company:'Example Systems',role:'Engineer',source:'LinkedIn Easy Apply',sheet:'2026 fall',rawStatus:'submitted',url:'https://example.test/jobs/demo'}]}});
  const before=(await store.read()).applications.applications[0],rawBefore=await readFile(path.join(store.dataDir,'applications.json'),'utf8');
  assert.equal(applicationChannel(before),'linkedin');assert.equal(await readFile(path.join(store.dataDir,'applications.json'),'utf8'),rawBefore);
  await saveApplication(store,{requestId:'demo-channel-correction',applicationId:before.id,expectedVersion:before._version,channel:'handshake',submissionState:'submitted'});
  const actual=(await new JsonStore(root).read()).applications.applications[0];assert.equal(actual.channel,'handshake');assert.equal(actual.source,before.source);assert.equal(actual.sheet,before.sheet);assert.equal(actual.resumeId,before.resumeId);assert.equal(actual.id,before.id);
  const p={applications:[{...before,channel:undefined,rawStatus:'oa_completed'}],source:{name:'Demo import'}};const preview=previewImport(await store.read(),p);
  await commitImport(store,{...p,requestId:'demo-channel-import',previewToken:preview.token,confirmed:true});assert.equal((await store.read()).applications.applications[0].channel,'handshake');
  await assert.rejects(async()=>saveApplication(store,{requestId:'demo-channel-invalid',applicationId:actual.id,expectedVersion:(await store.read()).applications.applications[0]._version,channel:'invented-platform'}),{status:400});
});
