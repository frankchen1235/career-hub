import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeApplications,applicationProgress,conversionGroups,roleCategory,statusEvidence} from '../server/analytics.mjs';
import {handleApi} from '../server/api.mjs';
import {localDb} from '../scripts/local-db.mjs';
const app=(id,rawStatus='submitted',label='Example — Data Scientist')=>({id,label,rawStatus,sheet:'2026 fall',resumeDirection:'AI',source:'LinkedIn'});
const origin='https://career.test';async function call(env,path,data){const r=await handleApi(new Request(origin+path,{method:data===undefined?'GET':'POST',headers:{'oai-authenticated-user-id':'test','oai-authenticated-user-email':'owner@example.test',origin,'content-type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)}),env);return {status:r.status,body:await r.json()};}
const payload=(s,apps,letter)=>({syncId:letter.repeat(64),expectedVersion:s._version,complete:true,source:{...s.source,sheet:'2026 fall',version:String(Number(s.source.version)+1),sha256:letter.repeat(64)},applications:apps});
test('submitted, blank, pending OA invitation, and generic interview requests do not invent progression',()=>{
 for(const s of ['submitted','','awaiting_assessment_invitation','interview_requested']){const p=applicationProgress(app('a',s));assert.equal(p.oaCompleted,false);assert.equal(p.interview,false);}
 assert.equal(applicationProgress(app('a','oa')).current,'oa_invited');assert.equal(applicationProgress(app('a','oa')).oaCompleted,false);assert.equal(applicationProgress(app('a','oa(still need to do)')).current,'oa_pending');
 assert.equal(applicationProgress(app('a','phone screen')).oaInvited,false);assert.equal(applicationProgress(app('a','phone screen')).phoneScreen,true);
});
test('only uniquely linked emails count; live coding differs from recorded and automated interviews',()=>{
 const a=app('a');const e={id:'event',applicationId:'a',matchState:'linked',format:'live',state:'scheduled',subject:'Technical interview with live coding'};
 assert.equal(applicationProgress(a,[e]).interview,true);assert.equal(applicationProgress(a,[{...e,matchState:'review'}]).interview,false);
 for(const format of ['recorded','automated'])assert.equal(applicationProgress(a,[{...e,format}]).interview,false);
 assert.equal(applicationProgress(a,[{...e,subject:'Recruiter phone screening'}]).phoneScreen,true);
 assert.equal(applicationProgress(a,[{...e,format:'assessment',state:'completed'}]).oaCompleted,true);
});
test('rates use applications, preserve rejection milestones, and exclude explicitly not-submitted rows',()=>{
 const apps=[app('a','oa_completed'),app('b','phone screen'),app('c','rejected'),app('d','closed — no longer accepting applications; not submitted')];
 const a=analyzeApplications(apps,[],[{id:'a',currentStage:'phone_screen'}],{c:{oaInvited:true,interview:true}});const [g]=conversionGroups(a.rows);
 assert.equal(g.n,3);assert.equal(g.oaInvited,2);assert.equal(g.oaCompleted,1);assert.equal(g.phoneScreen,2);assert.equal(g.interview,1);assert.equal(g.oaToPhoneRate,1);assert.equal(g.oaRate,2/3);assert.equal(a.excluded,1);assert.equal(a.rows[2].current,'closed');
});
test('job function never supplies employer industry; known directory and explicit corrections have provenance',()=>{
 const a=applicationProgress(app('a','submitted','Unknown Company — Healthcare Data Scientist'));assert.equal(a.industry,'Unknown');assert.equal(a.role,'Data science');
 assert.equal(applicationProgress(app('b','submitted','Example Systems AI Builder')).industry,'Software / AI');
 assert.equal(applicationProgress(app('c','submitted','Example SystemsFake Data Scientist')).industry,'Unknown');
 const corrected=applicationProgress(app('a'),[],{roleCategory:'Software engineering',industry:'Financial services',source:'User confirmation'});assert.equal(corrected.industry,'Financial services');assert.equal(corrected.role,'Software engineering');
 assert.equal(roleCategory(app('a','submitted','Example Data Engineer')),'Data engineering');
});
test('independent confirmed milestones resolve an automatic stage and contradictory confirmations are rejected',async()=>{
 const a=app('x');assert.equal(applicationProgress(a,[],{milestones:{oaCompleted:true}}).current,'oa_completed');assert.equal(applicationProgress(a,[],{milestones:{oaCompleted:true,phoneScreen:true}}).current,'phone_after_oa');
 assert.equal(applicationProgress(app('x','formal_interview'),[],{milestones:{interview:false}}).current,'review');
 const env={DB:localDb()};const id=(await call(env,'/api/state')).body.snapshot.applications[0].id;
 assert.equal((await call(env,'/api/classification',{applicationId:id,expectedVersion:0,currentStage:'phone_screen',milestones:{phoneScreen:false},source:'Contradictory fixture'})).status,400);
 assert.equal((await call(env,'/api/classification',{applicationId:id,expectedVersion:0,currentStage:'auto',milestones:{oaInvited:false,oaCompleted:true},source:'Contradictory fixture'})).status,400);
});
test('classification persists independently, requires evidence, rejects stale writes and updates revision',async()=>{
 const env={DB:localDb()};const state=(await call(env,'/api/state')).body,a=state.snapshot.applications[0];const before=(await call(env,'/api/revision')).body;
 const p={applicationId:a.id,expectedVersion:0,currentStage:'phone_screen',milestones:{oaCompleted:true},industry:'Financial services',source:'Synthetic test fixture only'};
 assert.equal((await call(env,'/api/classification',{...p,source:''})).status,400);assert.equal((await call(env,'/api/classification',p)).status,200);assert.equal((await call(env,'/api/classification',p)).status,409);
 assert.equal((await call(env,'/api/classification',{...p,expectedVersion:1,milestones:{oaCompleted:'yes'}})).status,400);
 const saved=(await call(env,'/api/state')).body;assert.equal(saved.classifications[0].industry,p.industry);assert.notEqual((await call(env,'/api/revision')).body.token,before.token);
 const result=analyzeApplications(saved.snapshot.applications,saved.events,saved.classifications);assert.equal(result.rows.find(r=>r.id===a.id).oaCompleted,true);assert.equal(result.rows.find(r=>r.id===a.id).phoneScreen,true);assert.equal(result.rows.find(r=>r.id===a.id).current,'phone_after_oa');
 const rpc=await call(env,'/mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'get_application_workspace',arguments:{}}});assert.equal(JSON.parse(rpc.body.result.content[0].text).classifications.length,1);
});
test('new applications change rates after sync and subsequent rejections retain historical milestones',async()=>{
 const env={DB:localDb()};let s=(await call(env,'/api/state')).body.snapshot;const id=s.applications[0].id;let apps=s.applications.map(a=>a.id===id?{...a,rawStatus:'oa_completed'}:a);
 apps.push({...apps[0],id:'fixture-new-application',label:'Fixture — Data Scientist',rawStatus:'phone screen'});
 assert.equal((await call(env,'/api/sync',payload(s,apps,'a'))).status,200);let state=(await call(env,'/api/state')).body;let results=analyzeApplications(state.snapshot.applications,state.events,state.classifications,state.snapshot.progressHistory);assert.equal(results.rows.length,9);assert.equal(results.rows.find(r=>r.id===id).oaCompleted,true);
 s=state.snapshot;apps=s.applications.map(a=>a.id===id?{...a,rawStatus:'rejected'}:a);assert.equal((await call(env,'/api/sync',payload(s,apps,'b'))).status,200);state=(await call(env,'/api/state')).body;results=analyzeApplications(state.snapshot.applications,state.events,state.classifications,state.snapshot.progressHistory);const historical=results.rows.find(r=>r.id===id);assert.equal(historical.current,'closed');assert.equal(historical.oaCompleted,true);assert.equal(historical.oaInvited,true);
});
