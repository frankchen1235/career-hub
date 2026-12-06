export const stages = ['submitted','application_viewed','action_required','assessment_requested','interview_requested','interview_scheduled','offer_received','rejected','withdrawn','closed','unknown'];
export const stageLabels = {submitted:'Applied',application_viewed:'Viewed',action_required:'Action needed',assessment_requested:'Assessment',interview_requested:'Interview invited',interview_scheduled:'Interview scheduled',offer_received:'Offer',rejected:'Rejected',withdrawn:'Withdrawn',closed:'Closed',unknown:'Unspecified'};
export function stage(raw='') {
  const s=raw.trim().toLowerCase();
  if(stages.includes(s)) return s;
  if(['submtited','submited','subbmitted','submmited'].includes(s)) return 'submitted';
  if(['oa','oa(still need to do)'].includes(s)) return 'assessment_requested';
  if(s==='phone screen') return 'interview_requested';
  if(['needs_manual_submission','take_home_assigned','take_home_submitted'].includes(s))return 'action_required';
  if(s==='action_required_preparation') return 'action_required';
  if(['oa_completed','assessment_completed','online_assessment_completed','oa_pending','assessment_pending','oa_invited'].includes(s))return 'assessment_requested';
  if(['phone_after_oa','phone_screen','phone_screening','recruiter_screen','phone_screen_completed','formal_interview','technical_interview','live_interview','onsite_interview'].includes(s))return 'interview_requested';
  return 'unknown';
}
export function cleanUrl(s='') {try {const u=new URL(s);return /^https?:$/.test(u.protocol)?u.href:'';}catch{return '';}}
export function classifyEmail(subject='',body='') {
  const text=(subject+'\n'+body).toLowerCase();
  // Only classify the supplied current message, never quoted correspondence.
  const t=text.split(/\n(?:on .+wrote:|from:|发件人[:：])/)[0];
  if(/^(?:canceled|cancelled|取消)/.test(subject.toLowerCase())||/(?:interview|booking|appointment).{0,25}(?:has been|is) cancel/.test(t))return {format:'unknown',eligible:false,eventState:'canceled',reason:'Cancellation notice. Review later correspondence before creating preparation.'};
  if(/(?:interview|面试).*(?:feedback survey|survey)|(?:survey|问卷).*(?:interview|面试)/.test(t)) return {format:'other',eligible:false,reason:'Interview feedback survey, not an invitation.'};
  if(/take[ -]?home|take.home assignment|project assignment|homework assignment/.test(t))return {format:'assessment',assessmentType:'take_home',eligible:false,reason:'Take-home project instructions. Confirm the exact application before creating its materials directory.'};
  if(/one.way|pre.recorded|record(?:ed| your| a) (?:video|interview|answers)|on.demand (?:video|interview)|asynchronous (?:video|interview)|录制.{0,8}(?:视频|面试)|单向|录播/.test(t)) return {format:'recorded',eligible:false,reason:'Instructions describe a recorded or asynchronous interview.'};
  if(/ai interview|automated interview|ai interviewer|自动.{0,6}面试/.test(t)) return {format:'automated',eligible:false,reason:'Automated interview; excluded from the live-interview preparation queue.'};
  const live=/(?:interviewer|our team|recruiter|with me|intro chat|phone screen|面试官|现场编程)/.test(t)&&/(?:zoom|teams|google meet|google meeting|phone|intro chat|video call|screen shar|现场|摄像头)/.test(t);
  if(live&&/(?:interview|screening|intro chat|面试)/.test(t)) return {format:'live',eligible:true,reason:'A live conversation with an interviewer is explicitly described.'};
  if(/online assessment|complete.{0,30}(?:assessment|coding challenge)|hackerrank|codesignal|测评|在线笔试/.test(t)) return {format:'assessment',eligible:false,reason:'Standalone assessment instructions.'};
  return {format:'unknown',eligible:false,reason:'The format is unclear. Review the instructions before preparing a live mock.'};
}
export function eligibleEvent(e){return e.format==='live'&&e.matchState==='linked'&&!['canceled','completed','rejected','closed'].includes(e.state);}
export function isPast(e,now=Date.now()){return !!e.scheduledAt&&new Date(e.scheduledAt).getTime()<now;}
export function topicFor(a,focus='technical') {
  if(focus!=='technical')return focus;
  const s=(a.label+' '+a.resumeDirection).toLowerCase();
  if(/data engineer|pipeline|etl/.test(s))return 'data';
  if(/\bai\b|llm|rag|forward deployed|agent/.test(s))return 'ai';
  if(/scientist|analyst|\bds\b|\bmle\b|machine learning/.test(s))return 'ml';
  return 'software';
}
const banks={
 recruiter:[['Walk me through your background and what interests you about this specific role.','Connect your experience to two responsibilities in the job description.'],['Which project best demonstrates the value you would bring to this team?','Describe your own contribution and the outcome.'],['What are you looking for in your next role?','Explain your priorities using concrete examples.'],['Tell me about a time you learned a new tool quickly to deliver a project.','Use situation, task, action, and result.'],['What questions do you have for us?','Ask about success measures and the work you would own.']],
 behavioral:[['Tell me about a time you disagreed with a teammate. How did you resolve it?','Explain the tradeoff, your action, and what changed.'],['Describe a project that did not go as planned.','Be specific about your responsibility and the lesson.'],['Tell me about a time you persuaded a stakeholder to change direction.','Show the evidence you used and the business outcome.'],['How have you handled an ambiguous requirement?','Explain how you clarified the goal and validated delivery.'],['What would you do differently on your most recent project?','Show reflection with one concrete improvement.']],
 ai:[['Walk me through the architecture of a RAG system you built or would build.','Cover ingestion, chunking, embeddings, retrieval, generation, and evaluation.'],['How would you measure retrieval quality separately from answer quality?','Discuss a labeled test set, recall, relevance, groundedness, and failure analysis.'],['How would you prevent a system from giving an unsupported answer?','Explain evidence thresholds, abstention, and testing.'],['A client says the AI answer is wrong. How do you investigate?','Trace source data, retrieval, prompts, model behavior, and logs.'],['How would you deploy and monitor an LLM application used by clients?','Discuss latency, cost, access control, versioning, and regression checks.']],
 data:[['Describe a Python data pipeline you have built.','Cover sources, transformations, destinations, orchestration, and validation.'],['How would you make a pipeline safe to rerun after a partial failure?','Explain idempotency, checkpoints, keys, and duplicate prevention.'],['A SQL query suddenly becomes slow. How would you diagnose it?','Discuss query plans, row counts, indexes, joins, and data skew.'],['How would you handle late-arriving data and schema changes?','Describe validation, versioning, and replay strategies.'],['How would you detect data leakage in a feature pipeline?','Explain event-time boundaries and train-only fitting.']],
 ml:[['Walk me through an ML project, from business goal to evaluation.','Define the target, baseline, split strategy, and metric.'],['How did you prevent data leakage in your model pipeline?','Discuss preprocessing fit, temporal splits, and feature availability.'],['How would you select metrics for an imbalanced classification problem?','Connect precision, recall, thresholds, and business costs.'],['Your offline metric improves but the business metric does not. What next?','Check distribution shifts, labels, experiments, and downstream effects.'],['How would you explain your model results to a nontechnical stakeholder?','Explain the decision, uncertainty, and next action.']],
 software:[['Walk me through the design of an application you built.','Explain the request flow, components, data storage, and your contribution.'],['How do you separate business logic from the API layer?','Give an example involving validation and errors.'],['How would you debug a production issue affecting only some users?','Discuss reproducibility, instrumentation, and safe mitigation.'],['How would you design an API that handles duplicate requests?','Explain idempotency, transactions, and retry behavior.'],['How do you use Git and automated checks to deliver changes?','Describe a real workflow and distinguish tools you have actually used.']],
 'system design':[['Design a recruiting email synchronization service.','Cover identity, pagination, deduplication, evidence, and status conflicts.'],['How would you make the system recover from a failed synchronization?','Explain checkpoints, retries, and reconciliation.'],['What would you store in the database versus object storage?','Discuss access patterns, retention, and ownership.'],['How would you keep Excel and a dashboard consistent?','Define a single writer, versions, and conflict handling.'],['What would you monitor before increasing the number of users?','Discuss error rates, latency, cost, and data correctness.']]
};
export function questionPlan(a,focus){return (banks[topicFor(a,focus)]??banks.software).map(([question,hint])=>({question,hint}));}
export function guidedFeedback(answer){
  const words=answer.trim().split(/\s+/).filter(Boolean).length;
  const own=/\bI\b|我/.test(answer), result=/\d|result|outcome|improv|reduc|increas|结果|提升|降低/i.test(answer);
  return {summary:'Structure review only. Technical correctness has not been evaluated by an AI model.',strengths:[...(own?['You identify your own contribution.']:[]),...(result?['You mention a result or measurement; explain how it was measured.']:[]),...(words>=60&&words<=260?['The answer is within a useful practice length.']:[])],improvements:[...(!own?['Clarify what you personally did.']:[]),...(!result?['Add a specific outcome and explain the evidence behind it.']:[]),...(words<60?['Develop the example: goal, action, tradeoff, and outcome.']:[]),...(words>260?['Shorten the answer around the two points most relevant to the question.']:[]),'Check your technical explanation against the job requirements.'],wordCount:words,technicalVerified:false};
}
export function probeFor(answer){
  if(/\b(?:95%|accuracy|准确率)\b/i.test(answer))return 'How was that accuracy measured, and what kinds of errors did the evaluation miss?';
  if(/retriev|rag|检索/i.test(answer))return 'How would you tell whether a bad answer came from retrieval or generation?';
  if(/leakage|泄漏/i.test(answer))return 'Which features might be unavailable at prediction time, and how would you test that?';
  if(/\bsql\b|join|索引/i.test(answer))return 'What would you inspect in the query plan before changing the query?';
  return null;
}
export function preparation(a,context={}){
  const t=topicFor(a);const topics={ai:['RAG architecture and grounded answers','Retrieval and answer evaluation','Client requirements and failure analysis'],data:['Python pipelines and Spark','SQL and data modeling','Idempotency and data quality'],ml:['Baselines and metric selection','Validation and leakage prevention','Business impact and communication'],software:['API and application design','Debugging and testing','Git and delivery workflow']}[t]??['Role motivation','Relevant project experience','Communication and problem solving'];
  return {topics,source:context.jd?'Based on your saved job description and role direction.':'Based on the role label and resume direction. Add the exact job description for better targeting.',gaps:[...(!context.jd?['Exact job description is not attached.']:[]),...(!context.resumeText?['Exact submitted resume is not attached; the tracker only supplies its direction.']:[]),...(!context.companyResearch?['Company research has not been supplied or verified.']:[])],questions:['What would success look like in the first 90 days?','Which technical or business problem would this role own first?','How does the team evaluate the quality of its work?']};
}
