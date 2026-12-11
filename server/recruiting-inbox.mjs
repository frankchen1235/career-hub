// Display projections only: moving to Past never changes completion evidence.
export const recruitingTabs = [['all','All follow-ups'],['assessment','OA / assessments'],['screening','Recorded / AI screening'],['phone','Phone screens'],['interview','Human interviews'],['review','Needs review'],['past','Past appointments'],['other','Other updates']];
export const recruitingLabels = {assessment:'OA / assessment',screening:'Recorded / AI screening',phone:'Phone screen',interview:'Human interview',unknown:'Format unclear',other:'Other update'};
export function recruitingKind(e) {
  if(e.format==='assessment') return 'assessment';
  if(['recorded','automated'].includes(e.format)) return 'screening';
  if(e.format==='live') return e.stage==='phone_screen'||(!e.stage&&/phone screen|phone interview|recruiter screen|intro(?:ductory)? (?:chat|call)|电话初筛/i.test([e.subject,e.excerpt].join(' ')))?'phone':'interview';
  return e.format==='other'?'other':'unknown';
}
export function reviewReasons(e) {
  return [...(e.matchState!=='linked'||!e.applicationId?['Application match needs confirmation']:[]),...(recruitingKind(e)==='unknown'?['Interview / assessment format is unclear']:[])];
}
const instant=v=>typeof v==='string'&&/T.*(?:Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(Date.parse(v))?Date.parse(v):null;
export function pastReason(e,now=Date.now()) {
  const kind=recruitingKind(e);
  if(kind==='other'&&!e.scheduledAt&&!e.dueAt) return '';
  if(['completed','canceled','rejected','closed','expired'].includes(e.state)) return ({completed:'Completed',canceled:'Canceled',rejected:'Rejected',closed:'Closed',expired:'Deadline passed · completion unconfirmed'})[e.state];
  const due=instant(e.dueAt);
  if(due!==null&&due<=now) return 'Deadline passed · completion unconfirmed';
  const appointment=instant(e.endsAt)??instant(e.scheduledAt);
  if(['phone','interview','unknown'].includes(kind)&&appointment!==null&&appointment<=now) return e.endsAt?'Appointment ended · completion unconfirmed':'Appointment time passed · completion unconfirmed';
  return '';
}
export function recruitingGroups(events,now=Date.now()) {
  const groups=Object.fromEntries(recruitingTabs.map(([key])=>[key,[]]));
  for(const e of events) {
    groups.all.push(e);
    if(reviewReasons(e).length) groups.review.push(e);
    if(pastReason(e,now)) groups.past.push(e);
    else {const kind=recruitingKind(e);if(groups[kind])groups[kind].push(e);}
  }
  for(const es of Object.values(groups)) es.sort((a,b)=>(instant(b.receivedAt)??0)-(instant(a.receivedAt)??0));
  return groups;
}
export function liveReady(e,now=Date.now()) {
  return e.format==='live'&&!reviewReasons(e).length&&!pastReason(e,now)&&!['completed','canceled','rejected','closed','expired'].includes(e.state);
}
