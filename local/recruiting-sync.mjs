import {readFile,readdir,mkdir,open,link,unlink} from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {validateScan,validateShape,syncConfigurationSchema,requestIdSchema,instant,scanPlan,mailboxSyncView,syncError} from '../shared/recruiting-sync.mjs';
import {workspaceSettings} from '../shared/workspace-settings.mjs';
import {activeLease} from './runtime-lease.mjs';

const base='.local/recruiting-sync';
const sorted=v=>Array.isArray(v)?v.map(sorted):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted(v[k])])):v;
export const scanHash=v=>createHash('sha256').update(JSON.stringify(sorted(v))).digest('hex');
const fileKey=id=>scanHash(id);
const requestFile=id=>base+'/requests/'+fileKey(id)+'.json';
const receiptFile=id=>base+'/receipts/'+fileKey(id)+'.json';
const normalized=value=>String(value||'').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
async function readJSON(store,relative,fallback=null){try{return JSON.parse(await readFile(await store.safePath(relative),'utf8'));}catch(e){if(e.code==='ENOENT')return fallback;throw e;}}
async function entries(store){try{return (await readdir(await store.safePath(base+'/requests'))).filter(f=>f.endsWith('.json'));}catch(e){if(e.code==='ENOENT')return [];throw e;}}
function scope(state,campaign){
  const sync=state.applications.mailboxSync;
  if(sync&&(sync.schemaVersion!==1||!Array.isArray(sync.scopes)))throw syncError('Unsupported mailbox synchronization metadata. Existing records were retained.',503);
  return sync?.scopes.find(s=>s.campaign===campaign);
}
function registered(state,campaign){if(!workspaceSettings(state.applications).campaigns.includes(campaign))throw syncError('Choose an explicitly registered campaign.');}
async function ensureQueue(store){
  if((await activeLease(store.root))?.kind==='migration')throw syncError('Workspace migration is in progress. Retry after it finishes.',503);
  for(const relative of ['.local',base,base+'/requests',base+'/receipts']){const dir=await store.safePath(relative);await mkdir(dir,{recursive:true,mode:0o700});await store.safePath(relative);}
}
export async function configureRecruitingSync(store,p,now=Date.now()){
  validateShape(p,syncConfigurationSchema);
  if(instant(p.baseline)===null||instant(p.baseline)>now)throw syncError('Choose a timezone-aware mailbox baseline no later than now.');
  return store.mutate({...p,operation:'configure_recruiting_sync'},async s=>{
    registered(s,p.campaign);const prior=scope(s,p.campaign);
    if(p.expectedVersion!==(prior?._version??0))throw syncError('Mailbox settings changed. Read current status before saving.',409);
    if(prior&&instant(prior.baseline)!==instant(p.baseline))throw syncError('An established baseline is immutable. Use a separate campaign for a different coverage scope.',409);
    const next=prior||{campaign:p.campaign,baseline:new Date(p.baseline).toISOString(),_version:1,configuredAt:new Date().toISOString()};
    s.applications.mailboxSync={schemaVersion:1,scopes:[...(s.applications.mailboxSync?.scopes||[]).filter(x=>x.campaign!==p.campaign),next]};
    s.applications._version++;store.event(s,'recruiting_sync_configured',null,{campaign:p.campaign,baseline:next.baseline});
    return next;
  });
}
export async function recruitingSyncStatus(store,{requestId,campaign,runThrough}={}){
  if(requestId){
    validateShape(requestId,requestIdSchema,'requestId');
    const receipt=await readJSON(store,receiptFile(requestId)),request=await readJSON(store,requestFile(requestId));
    if(campaign&&request?.payload.campaign!==campaign)throw syncError('This batch belongs to another campaign.',409);
    return receipt||{requestId,campaign:request?.payload.campaign,state:request?'pending':'not_found',confirmedSaved:false};
  }
  const state=await store.read();campaign??=workspaceSettings(state.applications).activeCampaign;registered(state,campaign);
  const outstandingRequests=[];
  for(const file of await entries(store)){
    const request=await readJSON(store,base+'/requests/'+file);if(request?.payload.campaign!==campaign)continue;
    const r=await readJSON(store,receiptFile(request.payload.requestId));if(r?.state==='verified')continue;
    outstandingRequests.push({requestId:request.payload.requestId,campaign,state:r?.state||'pending',scanFrom:request.payload.scanFrom,scanThrough:request.payload.scanThrough,queuedAt:request.queuedAt,reason:r?.reason});
  }
  outstandingRequests.sort((a,b)=>Date.parse(a.scanFrom)-Date.parse(b.scanFrom));
  const status={...scope(state,campaign),campaign,pending:outstandingRequests.filter(r=>r.state==='pending').length,failed:outstandingRequests.filter(r=>r.state==='needs_review').length,outstandingRequests,mode:'external_agent',scheduleVerified:false};
  if(runThrough&&(instant(runThrough)===null||instant(runThrough)>Date.now()+1000))throw syncError('Freeze runThrough at the starting UTC instant.');
  return {...mailboxSyncView(status),plan:scanPlan(status,runThrough)};
}
export async function allRecruitingSyncStatus(store){const settings=await store.getWorkspaceSettings();return {activeCampaign:settings.activeCampaign,scopes:await Promise.all(settings.campaigns.map(campaign=>recruitingSyncStatus(store,{campaign}))),scheduleVerified:false};}
export async function enqueueRecruitingScan(store,p){
  validateScan(p);const state=await store.read();registered(state,p.campaign);
  if(!scope(state,p.campaign))throw syncError('Configure this campaign’s mailbox baseline before submitting a scan.',409);
  await ensureQueue(store);
  const file=await store.safePath(requestFile(p.requestId)),payloadHash=scanHash(p),prior=await readJSON(store,requestFile(p.requestId));
  if(prior){if(prior.payloadHash!==payloadHash)throw syncError('This requestId already retains different immutable input.',409);return {requestId:p.requestId,queued:true,duplicate:true,confirmedSaved:false};}
  const staged=file+'.tmp-'+randomUUID(),handle=await open(staged,'wx',0o600);
  try{await handle.writeFile(JSON.stringify({schemaVersion:1,payload:p,payloadHash,queuedAt:new Date().toISOString()}));await handle.sync();}finally{await handle.close();}
  try{await link(staged,file);}catch(e){if(e.code!=='EEXIST')throw e;const current=await readJSON(store,requestFile(p.requestId));if(current?.payloadHash!==payloadHash)throw syncError('Immutable batch ID conflicts.',409);}finally{await unlink(staged).catch(()=>{});}
  return {requestId:p.requestId,queued:true,confirmedSaved:false};
}
function checkWindow(state,p){
  registered(state,p.campaign);const prior=scope(state,p.campaign);
  if(!prior)throw syncError('Configure a baseline first.',409);
  const checkpoint=instant(prior.checkedThrough)||instant(prior.baseline);
  if(instant(p.scanFrom)<instant(prior.baseline)||instant(p.scanFrom)>checkpoint)throw syncError('This scan leaves a coverage gap or precedes the saved baseline. Resume from verified coverage.',409);
  return prior;
}
export async function commitRecruitingScan(store,p,persist){
  validateScan(p);const initial=await store.read();checkWindow(initial,p);
  // Preflight the complete batch before saving any messages. A Gmail ID cannot
  // be rebound to another application or altered to represent another email.
  const existing=new Map((await store.listDocs('workspace-owner','event')).map(e=>[e.id,e]));
  for(const e of p.events){
    const app=e.applicationId&&initial.applications.applications.find(a=>a.id===e.applicationId);
    if(e.applicationId&&(!app||app.sheet!==p.campaign))throw syncError('Linked events must match an application in this exact campaign.',409);
    if(app&&(!e.company||!e.role||normalized(e.company)!==normalized(app.company)||normalized(e.role)!==normalized(app.role)||initial.applications.applications.filter(a=>a.sheet===p.campaign&&normalized(a.company)===normalized(e.company)&&normalized(a.role)===normalized(e.role)).length!==1))throw syncError('Employer and exact role must uniquely match the selected application; otherwise keep the message in review.',409);
    const old=existing.get(e.id);
    if(old&&(old.messageId!==e.messageId||instant(old.receivedAt)!==instant(e.receivedAt)||old.applicationId&&e.applicationId&&old.applicationId!==e.applicationId))throw syncError('Existing message identity or application binding conflicts. Review it without overwriting user edits.',409);
  }
  const preservedIds=[];
  for(const event of p.events){
    // Revisit the normal idempotent path for existing messages too: their
    // document is preserved, but an interrupted take-home brief can finish.
    if(existing.has(event.id))preservedIds.push(event.id);
    const saved=await persist({...event,campaign:p.campaign});
    const reread=await store.getDoc('workspace-owner','event',event.id);
    if(!saved||!reread||reread.id!==event.id||reread.messageId!==event.messageId||instant(reread.receivedAt)!==instant(event.receivedAt))throw syncError('Recruiting event readback failed; coverage was not advanced.',503);
  }
  const payloadHash=scanHash(p);
  const result=await store.mutate({requestId:p.requestId,operation:'recruiting_scan',campaign:p.campaign,payloadHash},async s=>{
    const prior=checkWindow(s,p),checkpoint=instant(prior.checkedThrough)||instant(prior.baseline);
    // Recheck all message identities inside the same transaction as coverage.
    for(const event of p.events){const saved=store.doc(s,'event',event.id);if(!saved||saved.messageId!==event.messageId||instant(saved.receivedAt)!==instant(event.receivedAt))throw syncError('Final message verification failed.',503);if(saved.applicationId&&event.applicationId&&saved.applicationId!==event.applicationId)throw syncError('Application binding changed during the scan. Review current evidence.',409);}
    const next={...prior,coverageFrom:prior.baseline,checkedThrough:new Date(Math.max(checkpoint,instant(p.scanThrough))).toISOString(),lastSuccessAt:new Date().toISOString(),requestId:p.requestId,payloadHash,scannedMessages:p.scannedMessages,recruitingMessages:p.events.length};
    s.applications.mailboxSync.scopes=s.applications.mailboxSync.scopes.map(x=>x.campaign===p.campaign?next:x);s.applications._version++;
    store.event(s,'recruiting_scan_verified',null,{campaign:p.campaign,requestId:p.requestId,scanFrom:p.scanFrom,scanThrough:p.scanThrough,scannedMessages:p.scannedMessages,recruitingMessages:p.events.length,preservedIds});
    return {...next,scanFrom:p.scanFrom,scanThrough:p.scanThrough,preservedIds};
  });
  const final=scope(await store.read(),p.campaign);
  if(!final||instant(final.checkedThrough)<instant(result.checkedThrough))throw syncError('Mailbox checkpoint readback failed.',503);
  return result;
}
export function createRecruitingConsumer({store,consume,onError=()=>{}}){
  let running=false;
  return {async drain(){
    if(running)return;running=true;let lock,lockFile;
    try{
      await ensureQueue(store);lockFile=await store.safePath(base+'/consumer-lock');
      try{lock=await open(lockFile,'wx',0o600);await lock.writeFile(JSON.stringify({pid:process.pid}));}
      catch(e){if(e.code!=='EEXIST')throw e;let old;try{old=await readJSON(store,base+'/consumer-lock');}catch{return;}try{process.kill(old?.pid,0);}catch(signal){if(signal.code==='ESRCH')await unlink(lockFile).catch(()=>{});}return;}
      const requests=[];for(const file of await entries(store)){const entry=await readJSON(store,base+'/requests/'+file);if(entry)requests.push(entry);}
      requests.sort((a,b)=>Date.parse(a.payload.scanFrom)-Date.parse(b.payload.scanFrom));const blocked=new Set();
      for(const request of requests){
        const p=request.payload,receipt=await readJSON(store,receiptFile(p.requestId));
        if(['verified','needs_review'].includes(receipt?.state)||blocked.has(p.campaign))continue;
        try{
          if(scanHash(p)!==request.payloadHash)throw syncError('Retained scan integrity check failed.',409);
          const result=await consume(p);
          await store.atomic(receiptFile(p.requestId),JSON.stringify({requestId:p.requestId,campaign:p.campaign,state:'verified',confirmedSaved:true,verifiedAt:new Date().toISOString(),payloadHash:request.payloadHash,result}));
        }catch(e){
          const state=e.status>=400&&e.status<500?'needs_review':'pending';if(state==='pending')blocked.add(p.campaign);
          await store.atomic(receiptFile(p.requestId),JSON.stringify({requestId:p.requestId,campaign:p.campaign,state,confirmedSaved:false,reason:e.status?e.message:'Temporary local save failure. The retained batch will retry.'}));onError(e);
        }
      }
    }finally{if(lock){await lock.close();await unlink(lockFile).catch(()=>{});}running=false;}
  }};
}
