import {allRecruitingSyncStatus,scanHash} from './recruiting-sync.mjs';
import {recruitingTools,recruitingTool} from './recruiting-mcp.mjs';
import {APPLICATION_CHANNELS} from '../shared/application-channels.mjs';
import {backgroundServiceStatus} from './background-service.mjs';
import {JOB_CATEGORIES, JOB_CATEGORY_LABELS, RESUME_MATCHING_GUIDANCE} from '../shared/job-categories.mjs';
import {handleApi} from '../server/api.mjs';
import {candidateSettings, saveCandidateSettings} from './candidate-settings.mjs';
import {agentConnectionStatus, connectionPlan, beginAgentCheck, getAgentContext, reportAgentCapabilities} from './agent-connection.mjs';
import {workflowSection, templateArchive} from './agent-template.mjs';
import {saveApplication,recordProgress,createAssignment,updateAssignment,prepareInterview,previewImport,commitImport,addResume,updateResumeDirections,changeResumeStatus,saveAttachment,exportWorkspace} from './operations.mjs';
async function persistEvent(req,env,p){
 const r=await handleApi(new Request(new URL('/api/event',req.url),{method:'POST',headers:req.headers,body:JSON.stringify(p)}),env);
 if(!r.ok)return r;
 const event=await r.json();
 if(event.format==='assessment'&&event.assessmentType==='take_home'&&event.matchState==='linked'&&event.applicationId&&event.state==='invited'&&event.excerpt.trim()){
  const state=await env.DB.read(),a=state.applications.applications.find(a=>a.id===event.applicationId);
  const messageId=event.messageId||event.id;
  // An event retry must not recreate a task or overwrite a user's assignment edits.
  if(!a.assignments?.some(task=>task.messageId===messageId))await createAssignment(env.DB,{requestId:'take-home-'+event.id.replace(/[^\w:-]/g,'_').slice(0,120),applicationId:a.id,expectedVersion:a._version,confirmedTakeHome:true,title:event.subject,instructions:event.excerpt,evidence:event.reason||event.subject,messageId,receivedAt:event.receivedAt,dueAt:event.dueAt});
 }
 return Response.json(event);
}
const json=(x,status=200)=>Response.json(x,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const operations={'/api/applications/save':saveApplication,'/api/progress':recordProgress,'/api/assignments/create':createAssignment,'/api/assignments/update':updateAssignment,'/api/preparation/create':prepareInterview,'/api/import/commit':commitImport,'/api/resumes/add':addResume,'/api/resumes/directions':updateResumeDirections,'/api/resumes/status':changeResumeStatus,'/api/attachments/add':saveAttachment,'/api/export':exportWorkspace};
const descriptors=[
 ['get_workspace_settings','Read registered campaigns, the default campaign, timezone, region and settings revision.','/api/settings'],
 ['save_application','Save a confirmed application, or record an unsuccessful agent attempt for manual completion. Use the same application ID when the user submits it manually. Requires stable requestId, per-application expectedVersion, and confirmedSubmitted=true for a new successful submission.','/api/applications/save'],
 ['record_recruiting_progress','Record an evidenced stage change. OA invitations do not prove completion; recorded interviews do not count as live interviews.','/api/progress'],
 ['record_take_home','Record a uniquely matched, confirmed take-home assignment. Creates only its materials directory and brief; does not execute or submit it. Requires confirmedTakeHome, instructions, evidence, and current application version.','/api/assignments/create'],
 ['update_take_home','Update a take-home task after evidence of work or actual delivery. Submission requires confirmedSubmitted=true.','/api/assignments/update'],
 ['create_interview_preparation','Create materials only for a confirmed human phone or live interview.','/api/preparation/create'],
 ['preview_application_import','Preview a merge into registered workspace campaigns; never replace unrelated records.','/api/import/preview'],
 ['commit_application_import','Commit an explicitly reviewed merge with the current preview token.','/api/import/commit']
];
const common={requestId:{type:'string',description:'Stable retry ID, 8-150 characters.'},applicationId:{type:'string'},expectedVersion:{type:'integer',minimum:0}};
const capabilitySchema={type:'object',properties:{state:{type:'string',enum:['available','unavailable','unknown']},tool:{type:'string',maxLength:120},note:{type:'string',maxLength:400}},required:['state','tool','note'],additionalProperties:false};
const connectionTools=[
 {name:'get_agent_context',description:'Read the private candidate profile, preferences, confirmed answers, current workspace settings and registered resume metadata, multi-direction user labels and matching guidance. Labels alone never establish job fit. An optional guide verificationCode records only a connection readback receipt, never an application or external action.',inputSchema:{type:'object',properties:{verificationCode:{type:'string'}},additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}},
 {name:'get_agent_workflow',description:'Read the bundled public career-hub-agent instructions or an allowlisted reference. Never supplies another user’s profile or credentials.',inputSchema:{type:'object',properties:{section:{type:'string',enum:['overview','applications','followups','tracking','mailbox']}},additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}},
 {name:'report_agent_capabilities',description:'After a successful connection check, record tool-inventory observations for browser, uploads and mailbox. These are agent-reported, not independently verified. Do not read mail, upload files or start external actions to test capabilities.',inputSchema:{type:'object',properties:{requestId:common.requestId,connectionId:{type:'string'},expectedVersion:common.expectedVersion,verificationCode:{type:'string'},capabilities:{type:'object',properties:{browser:capabilitySchema,uploads:capabilitySchema,mailbox:capabilitySchema},required:['browser','uploads','mailbox'],additionalProperties:false}},required:['requestId','connectionId','expectedVersion','verificationCode','capabilities'],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}}
];
const schemas={
 get_workspace_settings:{type:'object',properties:{},additionalProperties:false},
 save_application:{type:'object',properties:{...common,campaign:{type:'string',description:'Registered campaign label, read from workspace settings. Pin this for agent submissions.'},company:{type:'string'},role:{type:'string'},label:{type:'string'},category:{type:'string',enum:JOB_CATEGORIES,description:'Job category, independent of resume direction labels.'},url:{type:'string'},source:{type:'string'},channel:{type:'string',enum:['auto',...APPLICATION_CHANNELS.map(([key])=>key)],description:'Job-search platform or referral channel, independent of ATS and submitting actor.'},location:{type:'string'},appliedAt:{type:'string'},submissionState:{type:'string',enum:['needs_manual','submitted','not_submitted']},confirmedSubmitted:{type:'boolean'},submittedBy:{type:'string',enum:['manual','agent']},resumeId:{type:['string','null']},failureReason:{type:'string'},jd:{type:'string'},notes:{type:'string'}},required:['requestId','expectedVersion'],additionalProperties:false},
 record_recruiting_progress:{type:'object',properties:{...common,stage:{type:'string'},evidence:{type:'string'},occurredAt:{type:'string'},messageId:{type:'string'},outcome:{type:'string',enum:['closed','rejected','withdrawn']}},required:['requestId','applicationId','expectedVersion','stage','evidence'],additionalProperties:false},
 record_take_home:{type:'object',properties:{...common,confirmedTakeHome:{type:'boolean'},title:{type:'string'},instructions:{type:'string'},evidence:{type:'string'},messageId:{type:'string'},receivedAt:{type:'string'},dueAt:{type:['string','null']}},required:['requestId','applicationId','expectedVersion','confirmedTakeHome','instructions','evidence'],additionalProperties:false},
 update_take_home:{type:'object',properties:{...common,assignmentId:{type:'string'},state:{type:'string',enum:['in_progress','submitted','canceled']},confirmedSubmitted:{type:'boolean'},evidence:{type:'string'},occurredAt:{type:'string'}},required:['requestId','applicationId','expectedVersion','assignmentId','state'],additionalProperties:false},
 create_interview_preparation:{type:'object',properties:common,required:['requestId','applicationId','expectedVersion'],additionalProperties:false},
 preview_application_import:{type:'object',properties:{applications:{type:'array',items:{type:'object'}},source:{type:'object'}},required:['applications'],additionalProperties:false},
 commit_application_import:{type:'object',properties:{requestId:common.requestId,applications:{type:'array',items:{type:'object'}},source:{type:'object'},previewToken:{type:'string'},confirmed:{type:'boolean'}},required:['requestId','applications','previewToken','confirmed'],additionalProperties:false}
};
export async function localApi(req,env){const pathname=new URL(req.url).pathname;try{
 const agentRoute=pathname.startsWith('/api/agent-connection')||['/api/agent-context','/api/agent-verify','/api/agent-template'].includes(pathname);
 if(agentRoute||pathname==='/mcp'||pathname==='/api/resumes/status'||pathname==='/api/background-service'||pathname.startsWith('/api/recruiting/')){
  if(!req.headers.get('oai-authenticated-user-id')||req.headers.get('oai-authenticated-user-email')!==(env.OWNER_EMAIL||'owner@example.test'))return json({error:'Sign in to open your workspace.'},401);
  if(req.method==='POST'&&(req.headers.get('origin')!==new URL(req.url).origin||!req.headers.get('content-type')?.startsWith('application/json')))return json({error:'Use a same-origin JSON request.'},403);
 }
 const runtime={...env.AGENT_RUNTIME,origin:new URL(req.url).origin,transport:req.headers.get('x-career-hub-agent-transport')};
 const persistRecruiting=async e=>{const r=await persistEvent(req,env,e),saved=await r.json();if(!r.ok)throw Object.assign(Error(saved.error||'Recruiting save failed.'),{status:r.status});return saved;};
 const recruitingRoutes={'/api/recruiting/status':'get_recruiting_sync_status','/api/recruiting/configure':'configure_recruiting_sync','/api/recruiting/submit':'submit_recruiting_scan','/api/recruiting/retry':'retry_recruiting_scan'};
 if(recruitingRoutes[pathname]){
  if(pathname==='/api/recruiting/status'&&req.method==='GET')return json(await allRecruitingSyncStatus(env.DB));
  if(req.method!=='POST')return json({error:'Use a same-origin POST request.'},405);
  return json(await recruitingTool(recruitingRoutes[pathname],await req.json(),req,env,persistRecruiting));
 }
 if(pathname==='/api/revision'&&req.method==='GET'){
  const response=await handleApi(req,env);if(!response.ok)return response;
  const result=await response.json(),sync=await allRecruitingSyncStatus(env.DB);
  const summary=sync.scopes.map(({campaign,state,pending,failed,checkedThrough,lastSuccessAt,outstandingRequests})=>({campaign,state,pending,failed,checkedThrough,lastSuccessAt,outstandingRequests}));
  return json({...result,token:result.token+':mailbox:'+scanHash(summary)});
 }
 if(pathname==='/api/background-service'&&req.method==='GET')return json(await backgroundServiceStatus(env.DB,runtime));
 if(pathname==='/api/background-service')return json({error:'Use the displayed installer command to change login settings.'},405);
 if(pathname==='/api/agent-connection'&&req.method==='GET')return json(await agentConnectionStatus(env.DB,runtime));
 if(pathname==='/api/agent-connection/plan'&&req.method==='POST')return json(await connectionPlan(env.DB,await req.json(),runtime));
 if(pathname==='/api/agent-connection/check'&&req.method==='POST')return json(await beginAgentCheck(env.DB,await req.json(),runtime));
 if(pathname==='/api/agent-context'&&req.method==='GET')return json(await getAgentContext(env.DB,{},runtime));
 if(pathname==='/api/agent-verify'&&req.method==='POST')return json(await getAgentContext(env.DB,await req.json(),runtime));
 if(pathname==='/api/agent-template'&&req.method==='GET')return new Response(await templateArchive(runtime.appRoot),{headers:{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="career-hub-agent.zip"','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 if(pathname==='/api/candidate-settings'){
  if(!req.headers.get('oai-authenticated-user-id')||req.headers.get('oai-authenticated-user-email')!==(env.OWNER_EMAIL||'owner@example.test'))return json({error:'Sign in to open your workspace.'},401);
  if(req.method==='GET')return json(await candidateSettings(env.DB));
  if(req.method==='POST'){
   if(req.headers.get('origin')!==new URL(req.url).origin)return json({error:'Invalid request origin.'},403);
   if(!req.headers.get('content-type')?.startsWith('application/json'))return json({error:'JSON is required.'},415);
   return json(await saveCandidateSettings(env.DB,await req.json(),{origin:new URL(req.url).origin}));
  }
  return json({error:'Method not allowed.'},405);
 }
 if(['/api/sync','/api/snapshot','/api/agent/sync'].includes(pathname))return json({error:'Local JSON is authoritative. Use the reviewed merge import or per-application save; workbook snapshots cannot replace this workspace.'},409);
 if(pathname==='/api/state'&&req.method==='GET'){const r=await handleApi(req,env);if(!r.ok)return r;const p=await r.json();const s=await env.DB.read();return json({...p,settings:p.snapshot.workspaceSettings,companies:s.companies.companies,resumes:s.resumes.resumes,jobCategories:JOB_CATEGORY_LABELS,resumeMatchingGuidance:RESUME_MATCHING_GUIDANCE,history:s.events,connections:{...p.connections,database:false,storage:'json',local:true,userDataDirectory:env.DB.root,dataDirectory:env.DB.dataDir,excel:'import_export',agent:'local_api',gmail:'agent_bridge',mailboxSync:await allRecruitingSyncStatus(env.DB),autoRefreshSeconds:15}});}
 if(pathname==='/api/event'&&req.method==='POST')return await persistEvent(req,env,await req.json());
 if(pathname==='/api/import/preview'&&req.method==='POST')return json(previewImport(await env.DB.read(),await req.json()));
 if(operations[pathname]&&req.method==='POST')return json(await operations[pathname](env.DB,await req.json()));
 if(pathname==='/api/health'){const settings=await env.DB.getWorkspaceSettings();return json({ok:true,storage:'json',period:settings.activeCampaign,campaigns:settings.campaigns,timeZone:settings.timeZone,directory:env.DB.dataDir});}
 if(pathname==='/mcp'&&req.method==='POST'){
  const p=await req.json();if(p.method==='tools/list'){
   const old=await handleApi(new Request(req.url,{method:'POST',headers:req.headers,body:JSON.stringify(p)}),env);const rpc=await old.json();rpc.result.tools=rpc.result.tools.filter(t=>!['sync_confirmed_tracker','sync_application_snapshot'].includes(t.name));for(const [name,description] of descriptors)rpc.result.tools.push({name,description,inputSchema:schemas[name]});rpc.result.tools.push(...connectionTools,...recruitingTools);return json(rpc);
  }
  if(p.method==='tools/call'){
   const name=p.params?.name;const args=p.params?.arguments||{};let result;
   if(recruitingTools.some(t=>t.name===name)){try{result=await recruitingTool(name,args,req,env,persistRecruiting);}catch(e){return json({jsonrpc:'2.0',id:p.id,result:{isError:true,content:[{type:'text',text:e.status?e.message:'Mailbox writeback has not been verified.'}]}});}}
   else if(connectionTools.some(t=>t.name===name)){
    try{result=name==='get_agent_context'?await getAgentContext(env.DB,args,runtime):name==='get_agent_workflow'?await workflowSection(args.section,runtime.appRoot):await reportAgentCapabilities(env.DB,args,runtime);}
    catch(e){return json({jsonrpc:'2.0',id:p.id,result:{isError:true,content:[{type:'text',text:e.status?e.message:'The agent check failed. No connection has been confirmed.'}]}});}
   }
   else if(name==='get_application_workspace'){const s=await env.DB.read();const snapshot=env.DB.snapshot(s);result={snapshot,settings:snapshot.workspaceSettings,events:await env.DB.listDocs('workspace-owner','event'),classifications:await env.DB.listDocs('workspace-owner','classification'),resumes:s.resumes.resumes,jobCategories:JOB_CATEGORY_LABELS,resumeMatchingGuidance:RESUME_MATCHING_GUIDANCE,mailboxSync:await allRecruitingSyncStatus(env.DB),history:s.events,sessions:s.sessions.sessions,contexts:s.applications.applications.map(a=>a.context).filter(Boolean),authority:'Local JSON files; do not write to the former cloud tracker or Excel.'};}
   else if(name==='ingest_recruiting_events'){if(!Array.isArray(args.events)||args.events.length>50)throw Object.assign(Error('Pass at most 50 events.'),{status:400});result=[];for(const e of args.events){const r=await persistEvent(req,env,e);if(!r.ok)return r;result.push(await r.json());}}
   else{const descriptor=descriptors.find(d=>d[0]===name);if(descriptor){if(descriptor[2]==='/api/settings')result=await env.DB.getWorkspaceSettings();else if(descriptor[2]==='/api/import/preview')result=previewImport(await env.DB.read(),args);else result=await operations[descriptor[2]](env.DB,args);}else if(['sync_confirmed_tracker','sync_application_snapshot'].includes(name))return json({jsonrpc:'2.0',id:p.id,result:{isError:true,content:[{type:'text',text:'Local JSON is authoritative. Use per-application saves or reviewed merge imports.'}]}});else return handleApi(new Request(req.url,{method:'POST',headers:req.headers,body:JSON.stringify(p)}),env);}
   return json({jsonrpc:'2.0',id:p.id,result:{...(result?.state==='needs_review'||result?.state==='not_found'?{isError:true}:{}),content:[{type:'text',text:JSON.stringify(result)}]}});
  }
  return handleApi(new Request(req.url,{method:'POST',headers:req.headers,body:JSON.stringify(p)}),env);
 }
 return handleApi(req,env);
 }catch(e){return json({error:e.status?e.message:'The local save failed. Existing records have been retained.'},e.status||500);}}
