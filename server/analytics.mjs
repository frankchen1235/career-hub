// Progress evidence is independent of who submitted an application.
import industries from '../examples/company-industries.json' with {type:'json'};
export const progressLabels={needs_manual:'Needs manual submission',take_home:'Take-home assignment',take_home_submitted:'Take-home submitted',no_followup:'No confirmed follow-up',oa_invited:'OA invited · completion unknown',oa_pending:'OA to do',oa_completed:'OA completed · awaiting next step',phone_screen:'Phone screening · OA not confirmed',phone_after_oa:'Phone screening · OA completed',interview:'Formal interview',recorded:'Recorded / automated screening',review:'Follow-up needs review',offer:'Offer',closed:'Closed',not_submitted:'Not submitted'};
export const roleCategories=['AI / LLM / Forward deployed','Machine learning','Data science','Data engineering','Data / Business analytics','Software engineering','Other / unclassified'];
export const industryCategories=['Software / AI','Financial services','Consulting / IT services','Staffing / Recruitment','Telecommunications','Healthcare / Life sciences','Retail / E-commerce','Media / Entertainment','Manufacturing / Hardware','Energy / Utilities','Transportation / Logistics','Education','Government / Nonprofit','Real estate','Other','Unknown'];
export const milestoneKeys=['oaInvited','oaCompleted','phoneScreen','interview'];
export function statusEvidence(raw=''){
 const s=raw.trim().toLowerCase().replaceAll(/[ -]+/g,'_');
 const flags={oaInvited:false,oaCompleted:false,phoneScreen:false,interview:false};let current='no_followup';
 if(/not_submitted/.test(s))current='not_submitted';
 else if(['rejected','closed','withdrawn'].includes(s))current='closed';
 else if(['oa_completed','assessment_completed','online_assessment_completed'].includes(s)){flags.oaInvited=flags.oaCompleted=true;current='oa_completed';}
 else if(['oa(still_need_to_do)','oa_pending','assessment_pending'].includes(s)){flags.oaInvited=true;current='oa_pending';}
 else if(['oa','assessment_requested','oa_invited'].includes(s)){flags.oaInvited=true;current='oa_invited';}
 else if(s==='needs_manual_submission')current='needs_manual';
 else if(s==='take_home_assigned')current='take_home';
 else if(s==='take_home_submitted')current='take_home_submitted';
 else if(s==='phone_after_oa'){flags.oaInvited=flags.oaCompleted=flags.phoneScreen=true;current='phone_after_oa';}
 else if(['phone_screen','phone_screening','recruiter_screen','phone_screen_completed'].includes(s)){flags.phoneScreen=true;current='phone_screen';}
 else if(['formal_interview','technical_interview','interview_scheduled','onsite_interview','live_interview'].includes(s)){flags.interview=true;current='interview';}
 else if(s==='offer_received')current='offer';
 else if(['video_screening','recorded_interview','automated_interview'].includes(s))current='recorded';
 else if(['interview_requested','action_required','action_required_preparation','screening_completed_pending_review','awaiting_assessment_invitation'].includes(s))current='review';
 return {...flags,current};
}
export function roleCategory(a){
 // Prefer the job title. Resume direction is not a reliable occupation label.
 const s=(a.role||a.label||'').toLowerCase();
 if(/data\s*engineer|analytics engineer|\betl\b|data pipeline/.test(s))return roleCategories[3];
 if(/machine learning|\bmle\b|\bml engineer|deep learning|computer vision/.test(s))return roleCategories[1];
 if(/data scien|data scienetist|\bds\b|scientist.*(?:data|recommendation)|statistical/.test(s))return roleCategories[2];
 if(/forward.?deployed|\bfde\b|\bai\b|artificial intelligence|\bllm\b|generative|prompt engineer|automation/.test(s))return roleCategories[0];
 if(/analyst|analytics|business intelligence|\bbi\b/.test(s))return roleCategories[4];
 if(/software|\bswe\b|full.?stack|front.?end|back.?end|developer|web engineer/.test(s))return roleCategories[5];
 return roleCategories[6];
}
export function industryFor(a){
 const s=(a.company||a.label||'').toLowerCase().trim();
 const match=industries.find(x=>x.aliases.some(alias=>s===alias||s.startsWith(alias+' ')||s.startsWith(alias+'-')||s.startsWith(alias+' —')));
 return match?{name:match.industry,source:match.source,method:'Company website'}:{name:'Unknown',source:'',method:'Needs classification'};
}
function eventEvidence(e){
 const f={};if(e.assessmentType==='take_home')return {current:e.state==='completed'?'take_home_submitted':'take_home'};if(e.format==='assessment'){f.oaInvited=true;if(e.state==='completed')f.oaCompleted=true;return {...f,current:e.state==='completed'?'oa_completed':'oa_invited'};}
 if(['recorded','automated'].includes(e.format))return {current:'recorded'};
 if(e.format==='live'){
  if(e.stage==='phone_screen'||/phone screen|recruiter screen|intro chat/i.test([e.subject,e.excerpt].join(' ')))return {phoneScreen:true,current:'phone_screen'};
  if(e.stage==='interview'||/technical interview|live coding|technical screening|coding test|onsite|final interview/i.test([e.subject,e.excerpt].join(' ')))return {interview:true,current:'interview'};
 }
 return {current:'review'};
}
const rank={needs_manual:0,take_home:3,take_home_submitted:4,no_followup:0,review:1,recorded:2,oa_invited:3,oa_pending:3,oa_completed:4,phone_screen:5,phone_after_oa:5,interview:6,offer:7};
export function applicationProgress(a,events=[],classification={},history={}){
 const raw=statusEvidence(a.rawStatus);let current=raw.current;
 const flags=Object.fromEntries(milestoneKeys.map(k=>[k,!!(raw[k]||history[k])]));
 const evidence=[{kind:'Excel',description:a.rawStatus||'Blank status'}];
 for(const e of events){if(e.applicationId!==a.id||e.matchState!=='linked')continue;
  // A canceled invitation is historical evidence, not a scheduled task.
  const f=eventEvidence(e);for(const k of milestoneKeys)flags[k] ||= !!f[k];
  if((rank[f.current]??0)>(rank[current]??0)&&!['closed','not_submitted'].includes(current))current=f.current;
  evidence.push({kind:'Reviewed email',description:e.subject});
 }
 if(current==='no_followup')for(const [k,s] of [['oaInvited','oa_invited'],['oaCompleted','oa_completed'],['phoneScreen','phone_screen'],['interview','interview']])if(flags[k])current=s;
 for(const k of milestoneKeys)if(typeof classification.milestones?.[k]==='boolean')flags[k]=classification.milestones[k];
 if(classification.currentStage&&classification.currentStage!=='auto')current=classification.currentStage;
 const selected=statusEvidence(({oa_invited:'oa',oa_pending:'oa_pending',oa_completed:'oa_completed',phone_screen:'phone screen',phone_after_oa:'phone_after_oa',interview:'formal_interview'})[classification.currentStage]||'');
 for(const k of milestoneKeys)if(selected[k])flags[k]=true;
 if(flags.oaCompleted)flags.oaInvited=true;
 if((!classification.currentStage||classification.currentStage==='auto')&&!['closed','not_submitted'].includes(current)){
  for(const [k,s] of [['oaInvited','oa_invited'],['oaCompleted','oa_completed'],['phoneScreen','phone_screen'],['interview','interview']])if(flags[k]&&(rank[s]??0)>(rank[current]??0))current=s;
 }
 if(current==='phone_screen'&&flags.oaCompleted)current='phone_after_oa';
 if((current==='interview'&&!flags.interview)||(['phone_screen','phone_after_oa'].includes(current)&&!flags.phoneScreen)||(['oa_invited','oa_pending','oa_completed'].includes(current)&&!flags.oaInvited)||(current==='oa_completed'&&!flags.oaCompleted))current='review';
 if(a.submissionState==='needs_manual')current='needs_manual';
 if(a.submissionState==='not_submitted')current='not_submitted';
 const industry=a.companyIndustry&&a.companyIndustry!=='Unknown'?{name:a.companyIndustry,source:a.companyIndustrySource||''}:industryFor(a);
 return {id:a.id,application:a,current,...flags,role:classification.roleCategory||roleCategory(a),industry:classification.industry||industry.name,industrySource:classification.industry?classification.source:industry.source,classification, evidence,eligible:!['not_submitted','needs_manual'].includes(current),phase:flags.interview||flags.phoneScreen?'late':'early'};
}
export function analyzeApplications(apps,events=[],classifications=[],history={}){
 const byId=new Map(classifications.map(c=>[c.id,c]));const rows=apps.map(a=>applicationProgress(a,events,byId.get(a.id),history[a.id]));const eligible=rows.filter(r=>r.eligible);
 const totals=Object.fromEntries(milestoneKeys.map(k=>[k,eligible.filter(r=>r[k]).length]));
 return {rows,eligible,totals,excluded:rows.length-eligible.length,counts:Object.fromEntries(Object.keys(progressLabels).map(k=>[k,rows.filter(r=>r.current===k).length])),unknownIndustry:eligible.filter(r=>r.industry==='Unknown').length,unclassifiedRole:eligible.filter(r=>r.role===roleCategories.at(-1)).length};
}
export function conversionGroups(rows,dimension='role'){
 const groups=new Map();for(const r of rows.filter(x=>x.eligible)){const name=r[dimension];if(!groups.has(name))groups.set(name,{name,n:0,oaInvited:0,oaCompleted:0,phoneScreen:0,interview:0,oaCompletedToPhone:0});const g=groups.get(name);g.n++;for(const k of milestoneKeys)g[k]+=Number(r[k]);g.oaCompletedToPhone+=Number(r.oaCompleted&&r.phoneScreen);}
 return [...groups.values()].map(g=>({...g,oaRate:g.oaInvited/g.n,phoneRate:g.phoneScreen/g.n,interviewRate:g.interview/g.n,oaToPhoneRate:g.oaCompleted?g.oaCompletedToPhone/g.oaCompleted:null}));
}

export function retainProgressHistory(current,next){
 const history={...current.progressHistory};
 for(const a of [...current.applications,...next.applications]){const flags=statusEvidence(a.rawStatus);for(const k of milestoneKeys)if(flags[k])history[a.id]={...history[a.id],[k]:true};}
 return {...next,progressHistory:history};
}
