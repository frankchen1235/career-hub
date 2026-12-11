export const MAX_SCAN_DAYS=7;
export const OVERLAP_HOURS=48;
export const SYNC_STALE_MINUTES=90;
const string=maxLength=>({type:'string',maxLength});
export const requestIdSchema={type:'string',pattern:'^[\\w:-]{8,150}$',maxLength:150};
export const campaignSchema=string(80);
const time={type:['string','null'],maxLength:50};
export const recruitingEventSchema={type:'object',additionalProperties:false,properties:{
  id:string(150),messageId:string(100),threadId:string(100),subject:string(400),company:string(200),role:string(300),applicationId:string(120),suggestedApplicationId:string(120),excerpt:string(1800),reason:string(1200),dateNote:string(600),receivedAt:string(50),
  format:{type:'string',enum:['live','recorded','automated','assessment','unknown','other']},matchState:{type:'string',enum:['linked','review']},state:{type:'string',enum:['received','invited','scheduled','completed','canceled','rejected','closed','expired']},scheduledAt:time,endsAt:time,dueAt:time,assessmentType:{type:'string',enum:['take_home']},stage:{type:'string',enum:['phone_screen','interview']}
},required:['id','messageId','subject','receivedAt','format','matchState','state']};
export const recruitingScanSchema={type:'object',additionalProperties:false,properties:{requestId:requestIdSchema,campaign:campaignSchema,scanFrom:string(50),scanThrough:string(50),allPagesComplete:{type:'boolean',const:true},scannedMessages:{type:'integer',minimum:0},query:string(180),events:{type:'array',maxItems:500,items:recruitingEventSchema}},required:['requestId','campaign','scanFrom','scanThrough','allPagesComplete','scannedMessages','query','events']};
export const syncConfigurationSchema={type:'object',additionalProperties:false,properties:{requestId:requestIdSchema,campaign:campaignSchema,baseline:string(50),expectedVersion:{type:'integer',minimum:0}},required:['requestId','campaign','baseline','expectedVersion']};
export const syncError=(message,status=400)=>Object.assign(Error(message),{status});
export function validateShape(value,schema,label='request'){
  const type=value===null?'null':Array.isArray(value)?'array':typeof value,types=[schema.type].flat();
  if(!types.includes(type)&&!(types.includes('integer')&&Number.isSafeInteger(value)))throw syncError('Invalid '+label+'.');
  if(schema.const!==undefined&&value!==schema.const||schema.enum&&!schema.enum.includes(value))throw syncError('Invalid '+label+'.');
  if(type==='string'&&(value.length>(schema.maxLength??Infinity)||schema.pattern&&!new RegExp(schema.pattern).test(value)))throw syncError('Invalid '+label+'.');
  if(type==='number'&&(!Number.isFinite(value)||value<(schema.minimum??-Infinity)))throw syncError('Invalid '+label+'.');
  if(type==='object'){
    for(const key of schema.required||[])if(!Object.hasOwn(value,key))throw syncError('Missing '+label+'.'+key+'.');
    for(const [key,field] of Object.entries(value)){if(!Object.hasOwn(schema.properties,key))throw syncError('Unsupported '+label+' field: '+key+'.');validateShape(field,schema.properties[key],label+'.'+key);}
  }
  if(type==='array'){if(value.length>schema.maxItems)throw syncError('Too many '+label+'.');for(const item of value)validateShape(item,schema.items,label+' item');}
}
export function instant(value){return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:\d\d)$/.test(value)&&Number.isFinite(Date.parse(value))?Date.parse(value):null;}
export const scanQuery=(from,through)=>'in:anywhere after:'+(Math.floor(Date.parse(from)/1000)-1)+' before:'+Math.ceil(Date.parse(through)/1000);
export function validateScan(p,now=Date.now()){
  validateShape(p,recruitingScanSchema);
  const from=instant(p.scanFrom),through=instant(p.scanThrough);
  if(from===null||through===null||from>=through||through>now+1000||through-from>MAX_SCAN_DAYS*86400000)throw syncError('Use a timezone-aware scan window of at most seven days ending no later than the run start.');
  if(p.query!==scanQuery(p.scanFrom,p.scanThrough))throw syncError('Use the exact all-folder Gmail query for this scan window; do not add mailbox exclusions.');
  if(p.scannedMessages<p.events.length)throw syncError('Count every unique search result, including ignored messages.');
  const ids=new Set();
  for(const event of p.events){
    if(!/^[A-Za-z0-9_-]{1,100}$/.test(event.messageId)||event.id!=='gmail:'+event.messageId||ids.has(event.messageId)||!event.subject.trim())throw syncError('Use unique gmail:MESSAGE_ID event IDs and actual subjects.');
    ids.add(event.messageId);
    const received=instant(event.receivedAt);
    if(received===null||received<from||received>=through)throw syncError('Every event needs its real received time inside the declared window.');
    for(const key of ['scheduledAt','endsAt','dueAt'])if(event[key]&&instant(event[key])===null)throw syncError('Use an evidenced timezone-aware '+key+' or preserve the wording in dateNote.');
    if(event.scheduledAt&&event.endsAt&&instant(event.endsAt)<instant(event.scheduledAt))throw syncError('Interview end cannot precede its start.');
    if(event.matchState==='linked'&&!event.applicationId||event.matchState==='review'&&event.applicationId)throw syncError('Unresolved matches must remain in review without an applicationId.');
    if(event.assessmentType&&event.format!=='assessment'||event.stage&&event.format!=='live')throw syncError('The stage or assessment type conflicts with the reviewed format.');
    for(const key of ['excerpt','reason','dateNote'])if(/https?:\/\/|\b(?:password|passcode|access token|verification code)\s*[:=]\s*\S+/i.test(event[key]||''))throw syncError('Remove URLs, credentials and private access codes from minimized evidence.');
  }
  if(JSON.stringify(p).length>2000000)throw syncError('Scan payload exceeds the minimized evidence limit.');
  return p;
}
export function scanPlan(status,runThrough=new Date().toISOString()){
  if(!status.baseline)return {runThrough,windows:[]};
  const baseline=instant(status.baseline),checkpoint=instant(status.checkedThrough)??baseline,end=instant(runThrough);
  if(end===null||end<=baseline)return {runThrough,windows:[]};
  let start=Math.max(baseline,checkpoint-OVERLAP_HOURS*3600000);
  const windows=[];
  while(start<end&&windows.length<60){const through=Math.min(end,start+MAX_SCAN_DAYS*86400000),scanFrom=new Date(start).toISOString(),scanThrough=new Date(through).toISOString();windows.push({scanFrom,scanThrough,query:scanQuery(scanFrom,scanThrough)});start=through;}
  return {runThrough,overlapHours:OVERLAP_HOURS,windows,moreRemaining:start<end};
}
export function mailboxSyncView(status={},now=Date.now()){
  const behind=status.checkedThrough?Math.max(0,now-Date.parse(status.checkedThrough)):null;
  return {...status,state:!status.baseline?'setup':status.failed?'needs_review':status.pending?'pending':!status.checkedThrough?'never':behind>SYNC_STALE_MINUTES*60000?'behind':'current',behindMinutes:behind===null?null:Math.floor(behind/60000)};
}
