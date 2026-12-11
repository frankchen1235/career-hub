import test from 'node:test';
import assert from 'node:assert/strict';
import {recruitingKind,recruitingGroups,reviewReasons,pastReason,liveReady} from '../server/recruiting-inbox.mjs';
import {eligibleEvent} from '../server/domain.mjs';
import {applicationProgress,analyzeApplications} from '../server/analytics.mjs';
import {mkdtemp,rm,readdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {JsonStore} from '../local/json-store.mjs';
import {localApi} from '../local/router.mjs';
const now=Date.parse('2026-12-10T02:00:00Z');
const event=(p={})=>({id:'demo-event',format:'live',matchState:'linked',applicationId:'demo-app',state:'invited',...p});
test('OA, recorded behavioral screening, phone screens, and human interviews have separate views',()=>{
  const es=[event({id:'oa',format:'assessment'}),event({id:'bq',format:'recorded'}),event({id:'ai',format:'automated'}),event({id:'phone',stage:'phone_screen'}),event({id:'human',stage:'interview'})];
  const g=recruitingGroups(es,now);assert.equal(g.assessment.length,1);assert.equal(g.screening.length,2);assert.equal(g.phone.length,1);assert.equal(g.interview.length,1);
  assert.equal(liveReady(es[0],now),false);assert.equal(liveReady(es[1],now),false);assert.equal(liveReady(es[3],now),true);
  assert.equal(recruitingKind(event({subject:'Phone screen with our recruiter'})),'phone');
});
test('both unclear formats and ambiguous application matches need review, including historical items',()=>{
  const unknown=event({format:'unknown'}),unmatched=event({matchState:'review',applicationId:''}),old=event({format:'unknown',state:'completed'});
  assert.equal(reviewReasons(unknown).length,1);assert.equal(reviewReasons(unmatched).length,1);assert.equal(reviewReasons({...unknown,applicationId:''}).length,2);
  assert.equal(liveReady(unmatched,now),false);const g=recruitingGroups([unknown,unmatched,old],now);assert.equal(g.review.length,3);assert.equal(g.past.length,1);
});
test('elapsed OA deadlines and appointments move to Past without fabricating completion',()=>{
  const due=event({id:'oa',format:'assessment',dueAt:'2026-12-09T17:00:00-08:00'}),live=event({id:'live',scheduledAt:'2026-12-09T16:00:00-08:00'});
  const g=recruitingGroups([due,live],now);assert.equal(g.past.length,2);assert.equal(g.assessment.length,0);assert.equal(g.interview.length,0);
  assert.match(pastReason(due,now),/completion unconfirmed/);assert.equal(due.state,'invited');assert.equal(liveReady(live,now),false);assert.equal(eligibleEvent(live,now),false);
  const future={...due,dueAt:'2026-12-10T01:00:00-08:00'};assert.equal(pastReason(future,now),'');
});
test('known end time keeps an in-progress interview current; unknown deadline timezone is not guessed',()=>{
  assert.equal(pastReason(event({scheduledAt:'2026-12-10T01:50:00Z',endsAt:'2026-12-10T02:20:00Z'}),now),'');
  assert.equal(pastReason(event({format:'assessment',dueAt:'2026-12-09'}),now),'');
  assert.equal(pastReason(event({state:'canceled'}),now),'Canceled');
});
test('receipts do not create action-needed stages and explicit rejection preserves historical OA milestones',()=>{
  const a={id:'demo-app',label:'Demo Engineer',rawStatus:'submitted'};
  const receipt=event({format:'other',state:'received',subject:'Application received',receivedAt:'2026-12-01T00:00:00Z'});
  assert.equal(applicationProgress(a,[receipt]).current,'no_followup');
  const oa=event({format:'assessment',state:'completed',receivedAt:'2026-12-02T00:00:00Z'});
  const rejected=event({format:'other',state:'rejected',receivedAt:'2026-12-03T00:00:00Z'});
  const progress=applicationProgress(a,[receipt,oa,rejected]);assert.equal(progress.current,'closed');assert.equal(progress.oaCompleted,true);
});

test('newer acknowledgements cannot hide a rejection, and explicit user stage corrections survive',()=>{
  const a={id:'demo-app',label:'Demo Engineer',rawStatus:'submitted'};
  const events=[event({format:'assessment',state:'completed',receivedAt:'2026-12-01T00:00:00Z'}),event({format:'other',state:'rejected',receivedAt:'2026-12-02T00:00:00Z'}),event({format:'other',state:'received',receivedAt:'2026-12-03T00:00:00Z'})];
  assert.equal(applicationProgress(a,events).current,'closed');
  const corrected=applicationProgress(a,events,{currentStage:'oa_completed'});
  assert.equal(corrected.current,'oa_completed');assert.equal(corrected.oaCompleted,true);
  assert.equal(applicationProgress(a,[event({state:'canceled'})]).current,'review');
});

test('receipt ordering compares instants across offsets; elapsed deadlines never mutate saved states',()=>{
  const earlier=event({id:'demo-earlier',receivedAt:'2026-12-10T09:00:00+09:00'}),later=event({id:'demo-later',receivedAt:'2026-12-10T01:00:00Z'});
  assert.deepEqual(recruitingGroups([earlier,later],now).all.map(e=>e.id),['demo-later','demo-earlier']);
  const expired=event({format:'automated',state:'invited',dueAt:'2026-12-10T01:00:00Z'}),before=structuredClone(expired);
  assert.equal(recruitingGroups([expired],now).screening.length,0);assert.deepEqual(expired,before);
});

const origin='http://127.0.0.1:5174';
async function setup(t){
  const root=await mkdtemp(path.join(os.tmpdir(),'career-inbox-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const store=new JsonStore(root);
  await store.initialize({snapshot:{applications:[{id:'demo-app',label:'Example Systems — Engineer',company:'Example Systems',role:'Engineer',sheet:'2026 fall',rawStatus:'submitted'}],source:{name:'Fictional inbox fixture'}}});
  return {store,root};
}
async function call(store,p){
  const r=await localApi(new Request(origin+'/api/event',{method:'POST',headers:{origin,'content-type':'application/json','oai-authenticated-user-id':'demo-owner','oai-authenticated-user-email':'owner@example.test'},body:JSON.stringify(p)}),{DB:store});
  return {status:r.status,body:await r.json()};
}
test('dates, source IDs, received state, and intentional edits persist across JSON store restart',async t=>{
  const {store,root}=await setup(t);
  const p=event({id:'demo-dated-event',messageId:'demo-message',threadId:'demo-thread',subject:'Demo interview',stage:'interview',state:'scheduled',scheduledAt:'2027-01-15T10:00:00-08:00',endsAt:'2027-01-15T11:00:00-08:00',dueAt:'2027-01-14T17:00:00-08:00',receivedAt:'2026-12-10T09:00:00-08:00',dateNote:'Original invitation says Pacific time.'});
  const saved=await call(store,p);assert.equal(saved.status,200);assert.equal(saved.body.endsAt,'2027-01-15T19:00:00.000Z');assert.equal(saved.body.dueAt,'2027-01-15T01:00:00.000Z');
  // A partial review preserves the original received time, IDs, and other evidence.
  const edited=await call(store,{id:p.id,subject:p.subject,expectedVersion:saved.body._version,reason:'User corrected this note.'});assert.equal(edited.status,200);
  const stale=await call(store,{...p,expectedVersion:saved.body._version,reason:'Stale overwrite'});assert.equal(stale.status,409);
  const current=(await new JsonStore(root).listDocs('workspace-owner','event')).find(e=>e.id===p.id);
  assert.equal(current.reason,'User corrected this note.');assert.equal(current.threadId,'demo-thread');assert.equal(current.receivedAt,'2026-12-10T17:00:00.000Z');assert.equal(current.endsAt,saved.body.endsAt);assert.equal(current.dateNote,p.dateNote);
  const retry=await call(store,p);assert.equal(retry.body.reason,current.reason);assert.equal(retry.body._version,current._version);
  const receipt=await call(store,event({id:'demo-receipt',format:'other',subject:'Demo received',state:'received'}));assert.equal(receipt.body.state,'received');
});
test('invalid or timezone-less dates and reversed appointments are rejected without a write',async t=>{
  const {store}=await setup(t);
  for(const field of ['receivedAt','scheduledAt','endsAt','dueAt']){
    const r=await call(store,event({id:'demo-invalid-'+field,subject:'Demo invalid date',[field]:'2027-01-10T10:00:00'}));assert.equal(r.status,400);assert.match(r.body.error,/timezone/);
  }
  assert.equal((await call(store,event({id:'demo-reversed',subject:'Demo reversed',scheduledAt:'2027-01-10T11:00:00Z',endsAt:'2027-01-10T10:00:00Z'}))).status,400);
  assert.equal((await store.listDocs('workspace-owner','event')).length,0);
});
test('a uniquely reviewed take-home preserves its deadline and creates only one brief',async t=>{
  const {store,root}=await setup(t);
  const p=event({id:'demo-take-home',subject:'Demo take-home',excerpt:'Build a fictional example project.',format:'assessment',assessmentType:'take_home',dueAt:'2027-01-15T17:00:00-08:00',receivedAt:'2026-12-10T12:00:00Z',matchState:'review',applicationId:''});
  assert.equal((await call(store,p)).status,200);assert.equal((await readdir(root)).includes('assignments'),false);
  assert.equal((await call(store,{...p,applicationId:'demo-app',matchState:'linked',expectedVersion:1})).status,200);
  let app=(await store.read()).applications.applications[0];assert.equal(app.assignments.length,1);assert.equal(app.assignments[0].dueAt,'2027-01-16T01:00:00.000Z');assert.equal(app.assignments[0].state,'assigned');
  assert.equal((await call(store,p)).status,200);
  app=(await new JsonStore(root).read()).applications.applications[0];assert.equal(app.assignments.length,1);
});

test('rejections and position closures survive restart without erasing OA, phone or interview milestones',async t=>{
  for(const outcome of ['rejected','closed']){
    const {store,root}=await setup(t);
    const messages=[
      event({id:'demo-oa',subject:'Demo assessment completion confirmed',format:'assessment',state:'completed',receivedAt:'2026-12-01T12:00:00Z'}),
      event({id:'demo-phone',subject:'Demo recruiter screen',stage:'phone_screen',receivedAt:'2026-12-02T12:00:00Z'}),
      event({id:'demo-interview',subject:'Demo human technical interview',stage:'interview',receivedAt:'2026-12-03T12:00:00Z'}),
      event({id:'demo-result',subject:'Demo explicit recruiting result',format:'other',state:outcome,receivedAt:'2026-12-04T12:00:00Z'}),
      event({id:'demo-receipt',subject:'Demo later acknowledgement',format:'other',state:'received',receivedAt:'2026-12-05T12:00:00Z'})
    ];
    for(const message of messages)assert.equal((await call(store,message)).status,200);
    const restarted=new JsonStore(root),state=await restarted.read(),saved=await restarted.listDocs('workspace-owner','event');
    const app=state.applications.applications[0],analysis=analyzeApplications([app],saved,app.classification?[app.classification]:[],state.applications.progressHistory);
    assert.equal(app.currentStage,'closed');assert.equal(analysis.rows[0].current,'closed');
    assert.deepEqual(analysis.totals,{oaInvited:1,oaCompleted:1,phoneScreen:1,interview:1});
    assert.equal(saved.find(e=>e.id==='demo-result').state,outcome);
    assert.equal(saved.find(e=>e.id==='demo-interview').state,'invited');
  }
});

test('an ambiguous rejection cannot close an application or erase its historical progress',()=>{
  const a={id:'demo-app',label:'Example Systems — Engineer',rawStatus:'oa_completed'};
  const rejection=event({format:'other',state:'rejected',matchState:'review',receivedAt:'2026-12-05T12:00:00Z'});
  assert.equal(applicationProgress(a,[rejection]).current,'oa_completed');
  assert.equal(applicationProgress(a,[{...rejection,matchState:'linked',applicationId:'demo-another-role'}]).current,'oa_completed');
  assert.equal(recruitingGroups([rejection],now).review.length,1);
});
