import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {build} from 'esbuild';
import {JsonStore} from '../local/json-store.mjs';
import {initializeWorkspace} from '../scripts/init-workspace.mjs';
import {localApi} from '../local/router.mjs';
import {saveApplication,addResume} from '../local/operations.mjs';
import {analyzeApplications} from '../server/analytics.mjs';
import {updateApplicationDraft,submissionFormError,compareRecentApplications} from '../src/application-edit.mjs';
import {manualQueueRequest,removedManualApplications,queueRemovalNote} from '../src/manual-queue.mjs';

async function fixture(t) {
  const root=await mkdtemp(path.join(os.tmpdir(),'career-manual-public-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await initializeWorkspace(root);
  return new JsonStore(root);
}
const origin='http://127.0.0.1:5174';
const headers={origin,'content-type':'application/json','oai-authenticated-user-id':'local-owner','oai-authenticated-user-email':'owner@example.test'};
const call=(store,p)=>localApi(new Request(origin+'/api/applications/save',{method:'POST',headers,body:JSON.stringify(p)}),{DB:store});

test('empty manual submission dates use the selected timezone, preserve explicit dates and require renewed confirmation',()=>{
  const now=new Date('2026-12-09T02:00:00Z'),initial={submissionState:'needs_manual',appliedAt:'',confirmedSubmitted:false};
  for(const [timeZone,day] of [['America/Los_Angeles','2026-12-08'],['America/New_York','2026-12-08'],['Asia/Shanghai','2026-12-09'],['UTC','2026-12-09']]){
    let draft=updateApplicationDraft(initial,'submissionState','submitted',{now,timeZone});
    assert.equal(draft.appliedAt,day);
    assert.match(submissionFormError(draft,initial),/actually submitted/);
    draft=updateApplicationDraft(draft,'confirmedSubmitted',true,{now,timeZone});
    assert.equal(submissionFormError(draft,initial),'');
    draft=updateApplicationDraft(draft,'appliedAt','',{now,timeZone});
    assert.match(submissionFormError(draft,initial),/actual application date/);
    draft=updateApplicationDraft(draft,'appliedAt','2026-12-01',{now,timeZone});
    draft=updateApplicationDraft(draft,'submissionState','needs_manual',{now,timeZone});
    draft=updateApplicationDraft(draft,'submissionState','submitted',{now,timeZone});
    assert.equal(draft.appliedAt,'2026-12-01');assert.equal(draft.confirmedSubmitted,false);
  }
  const historical={submissionState:'submitted',appliedAt:''};
  assert.equal(updateApplicationDraft(historical,'notes','Preserve unknown historical date',{now,timeZone:'Asia/Tokyo'}).appliedAt,'');
  assert.equal(updateApplicationDraft(initial,'submissionState','submitted',{now:new Date('2026-07-02T06:30:00Z'),timeZone:'America/Los_Angeles'}).appliedAt,'2026-07-01');
  assert.equal(updateApplicationDraft(initial,'submissionState','submitted',{now:new Date('2026-07-02T07:30:00Z'),timeZone:'America/Los_Angeles'}).appliedAt,'2026-07-02');
});

test('manual queue removal and recovery retain identity, PDF reference, failure evidence, campaign, notes and submission metrics',async t=>{
  const store=await fixture(t),pdf=Buffer.from('%PDF-1.4\nSynthetic queue resume\n%%EOF');
  const resume=await addResume(store,{requestId:'queue-demo-resume-001',name:'Demo.pdf',directions:['DE'],base64:pdf.toString('base64')});
  const result=await saveApplication(store,{requestId:'queue-demo-create-001',expectedVersion:0,company:'Demo employer',role:'Data Engineer',category:'DE',submissionState:'needs_manual',resumeId:resume.id,failureReason:'Upload was blocked',notes:'Keep earlier notes.'});
  const before=(await store.read()).applications.applications[0];
  const p=manualQueueRequest(before,{reason:'filled',note:'Posting is no longer open.',requestId:'queue-demo-remove-001',now:new Date('2026-12-09T02:00:00Z'),timeZone:'Asia/Shanghai'});
  const response=await call(store,p);assert.equal(response.status,200);const saved=await response.json();
  assert.equal((await (await call(store,p)).json()).duplicate,true);
  let state=await store.read(),actual=state.applications.applications[0];
  assert.equal(actual.id,result.applicationId);assert.equal(actual._version,saved.version);
  assert.equal(actual.submissionState,'not_submitted');assert.equal(actual.submittedBy,null);
  for(const key of ['sheet','appliedAt','resumeId','attemptFailureReason'])assert.equal(actual[key],before[key]);
  assert.ok(actual.notes.includes('Keep earlier notes.'));assert.match(queueRemovalNote(actual),/2026-12-09.*Position filled/);
  assert.equal(removedManualApplications(state.applications.applications).length,1);
  assert.equal(analyzeApplications(state.applications.applications).eligible.length,0);
  assert.equal(state.events.some(e=>e.type==='application_submitted'),false);
  const restored=await call(store,manualQueueRequest(actual,{restore:true,requestId:'queue-demo-restore-001',timeZone:'Europe/London'}));
  assert.equal(restored.status,200);
  actual=(await store.read()).applications.applications[0];
  assert.equal(actual.id,before.id);assert.equal(actual.submissionState,'needs_manual');assert.equal(actual.resumeId,resume.id);
  assert.equal(removedManualApplications([actual]).length,0);
  assert.equal((await call(store,{...p,requestId:'queue-demo-stale-001'})).status,409);
  assert.throws(()=>manualQueueRequest({submissionState:'submitted'}),/changed/);
  assert.throws(()=>manualQueueRequest({submissionState:'not_submitted'},{restore:true}),/not removed/);
  assert.throws(()=>manualQueueRequest({submissionState:'needs_manual'},{reason:'rejected'}),/reason/);
});

test('confirmed manual submissions leave the queue and sort first among same-day applications after reload',async t=>{
  const store=await fixture(t);
  const first=await saveApplication(store,{requestId:'manual-first-create-001',expectedVersion:0,company:'Earlier demo',role:'Analyst',category:'DA',submissionState:'submitted',confirmedSubmitted:true,appliedAt:'2026-12-09'});
  const pending=await saveApplication(store,{requestId:'manual-pending-create-001',expectedVersion:0,company:'Manual demo',role:'Engineer',category:'SDE',submissionState:'needs_manual'});
  const initial=(await store.read()).applications.applications.find(a=>a.id===pending.applicationId);
  let draft=updateApplicationDraft(initial,'submissionState','submitted',{now:new Date('2026-12-09T02:00:00Z'),timeZone:'Asia/Shanghai'});
  draft=updateApplicationDraft(draft,'confirmedSubmitted',true);
  assert.equal(submissionFormError(draft,initial),'');
  const response=await call(store,{requestId:'manual-demo-confirm-001',applicationId:initial.id,expectedVersion:initial._version,appliedAt:draft.appliedAt,submissionState:draft.submissionState,submittedBy:'manual',confirmedSubmitted:true});
  assert.equal(response.status,200);const receipt=await response.json();
  const apps=(await new JsonStore(store.root).read()).applications.applications,actual=apps.find(a=>a.id===initial.id);
  assert.equal(actual.id,pending.applicationId);assert.equal(actual._version,receipt.version);assert.equal(actual.submittedBy,'manual');
  assert.equal(apps.filter(a=>a.submissionState==='needs_manual').length,0);
  assert.equal([...apps].sort(compareRecentApplications)[0].id,pending.applicationId);
  assert.ok(apps.find(a=>a.id===first.applicationId));
  assert.ok(compareRecentApplications({appliedAt:'2026-12-08',updatedAt:'2026-12-10T00:00:00Z'},{appliedAt:'2026-12-09'})>0);
  assert.ok(compareRecentApplications({appliedAt:'2026-12-09',updatedAt:'2026-12-09T10:00:00+08:00'},{appliedAt:'2026-12-09',updatedAt:'2026-12-09T03:00:00Z'})>0);
});

test('actual queue and form markup expose independent removal/recovery and manual confirmation controls',async()=>{
  const compiled=await build({stdin:{contents:`
    import React from 'react';
    import {renderToStaticMarkup} from 'react-dom/server.browser';
    import {ManualQueue,ApplicationForm} from './src/local-workspace.jsx';
    import {WorkspaceTimeContext} from './src/workspace-settings.jsx';
    export const render = (kind,props) => renderToStaticMarkup(React.createElement(WorkspaceTimeContext.Provider,{value:'Asia/Tokyo'},React.createElement(kind==='queue'?ManualQueue:ApplicationForm,props)));
  `,resolveDir:process.cwd(),loader:'jsx'},bundle:true,write:false,format:'esm',platform:'node',jsx:'automatic',minify:true,define:{'process.env.NODE_ENV':'"production"'}});
  const {render}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
  const html=render('queue',{applications:[{id:'pending',label:'Demo pending',submissionState:'needs_manual'},{id:'removed',label:'Demo removed',submissionState:'not_submitted',notes:'Manual queue removed (2026-12-09): Position filled'},{id:'done',label:'Demo submitted',submissionState:'submitted'}]});
  assert.match(html,/Remove Demo pending from manual queue/);assert.match(html,/Restore Demo removed to manual queue/);assert.doesNotMatch(html,/Demo submitted/);
  let nesting=0;for(const [tag] of html.matchAll(/<\/?button\b[^>]*>/g)){nesting+=tag.startsWith('</')?-1:1;assert.ok(nesting>=0&&nesting<=1);}assert.equal(nesting,0);
  const form=render('form',{initial:{submissionState:'submitted',appliedAt:''},campaigns:['Job search']});assert.match(form,/Application date not recorded/);assert.doesNotMatch(form,/Confirm submitted &amp; save/);
});
