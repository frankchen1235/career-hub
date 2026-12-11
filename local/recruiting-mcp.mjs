import {recruitingScanSchema,syncConfigurationSchema,requestIdSchema,campaignSchema,validateShape,syncError} from '../shared/recruiting-sync.mjs';
import {configureRecruitingSync,recruitingSyncStatus,enqueueRecruitingScan,commitRecruitingScan,createRecruitingConsumer} from './recruiting-sync.mjs';
export const recruitingTools=[
  {name:'get_recruiting_sync_status',description:'Read verified coverage, pending/review batch IDs and a 48-hour-overlap backfill plan for one registered campaign. Freeze runThrough once at run start and finish its windows in order. No Gmail access; coverage is based on agent-reported complete scans and verified local saves.',inputSchema:{type:'object',additionalProperties:false,properties:{requestId:requestIdSchema,campaign:campaignSchema,runThrough:{type:'string',maxLength:50}}},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}},
  {name:'configure_recruiting_sync',description:'Set a campaign’s initial mailbox coverage baseline, once explicitly chosen by the user. Baselines are immutable; configuring does not scan mail or create a schedule. Requires current settings expectedVersion from status (0 when unconfigured).',inputSchema:syncConfigurationSchema,annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}},
  {name:'submit_recruiting_scan',description:'Retain one immutable, fully paginated and reviewed Gmail window. Count all unique results, including ignored messages, but pass only minimized recruiting events. No full bodies, attachments, codes or private links. Pending is not success. Only a verified receipt with confirmedSaved=true and result.checkedThrough confirms local coverage. This tool never reads Gmail or sends mail.',inputSchema:recruitingScanSchema,annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}},
  {name:'retry_recruiting_scan',description:'Resume an existing immutable pending batch by ID. Does not require its payload again and never overwrites needs_review conflicts or user edits. Read status afterward; unknown IDs return not_found.',inputSchema:{type:'object',additionalProperties:false,properties:{requestId:requestIdSchema},required:['requestId']},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}}
];
export async function recruitingTool(name,args,req,env,persist){
  if(!req.headers.get('oai-authenticated-user-id')||req.headers.get('oai-authenticated-user-email')!==(env.OWNER_EMAIL||'owner@example.test'))throw syncError('Sign in to manage mailbox synchronization.',401);
  if(req.headers.get('origin')!==new URL(req.url).origin||!req.headers.get('content-type')?.startsWith('application/json'))throw syncError('Use a same-origin JSON request.',403);
  const tool=recruitingTools.find(t=>t.name===name);if(!tool)throw syncError('Unknown mailbox operation.');validateShape(args,tool.inputSchema);
  if(name==='get_recruiting_sync_status')return recruitingSyncStatus(env.DB,args);
  if(name==='configure_recruiting_sync')return configureRecruitingSync(env.DB,args);
  if(name==='submit_recruiting_scan')await enqueueRecruitingScan(env.DB,args);
  else{const receipt=await recruitingSyncStatus(env.DB,{requestId:args.requestId});if(receipt.state!=='pending')return receipt;}
  await (env.recruitingConsumer||createRecruitingConsumer({store:env.DB,consume:p=>commitRecruitingScan(env.DB,p,persist)})).drain();
  return recruitingSyncStatus(env.DB,{requestId:args.requestId});
}
