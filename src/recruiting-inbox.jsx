import {MailboxSyncCard} from './mailbox-sync.jsx';
import React, {useEffect, useState} from 'react';
import {formatWorkspaceDate} from '../shared/workspace-settings.mjs';
import {useWorkspaceTime} from './workspace-settings.jsx';
import {recruitingTabs, recruitingLabels, recruitingGroups, recruitingKind, reviewReasons, pastReason, liveReady} from '../server/recruiting-inbox.mjs';

export function RecruitingInbox({events, applications=[], filter, onFilter, onAdd, onReview, onPractice,mailboxSync,selectedCampaign,request}) {
  const {timeZone}=useWorkspaceTime();
  const [now,setNow]=useState(Date.now());
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),30000);return()=>clearInterval(timer);},[]);
  const groups=recruitingGroups(events,now), rows=groups[filter]||groups.all;
  const byId=new Map(applications.map(a=>[a.id,a]));
  const time=value=>formatWorkspaceDate(value,timeZone,{long:true,time:true});
  return <>
    {mailboxSync?<MailboxSyncCard sync={mailboxSync} selectedCampaign={selectedCampaign} request={request}/>:<section className="panel recruiting-source" aria-label="Recruiting mail source">
      <div><strong>Reviewed recruiting mail</strong><p>Add an email below, or ask your connected agent to review recruiting mail and save the relevant records.</p></div>
      <p className="quiet">Automatic mailbox checks are not configured in this edition. Workspace refresh reads saved records and does not scan your mailbox. Dates use {timeZone}.</p>
    </section>}
    <div className="interview-tabs recruiting-tabs" role="group" aria-label="Recruiting email filters">
      {recruitingTabs.map(([key,label])=><button key={key} className={filter===key?'active':''} aria-pressed={filter===key} onClick={()=>onFilter(key)}>{label}<span>{groups[key].length}</span></button>)}
      <button className="secondary" onClick={onAdd}>+ Add email</button>
    </div>
    <p className="quiet recruiting-help">Type tabs show current items. Past appointments includes ended interviews and expired assessment deadlines; passing a date does not prove completion. Needs review also includes past items with an uncertain format or application match. Scanned unmatched records keep their campaign; older records without a campaign remain visible across campaigns.</p>
    <div className="event-list">{rows.map(e=>{
      const reasons=reviewReasons(e), past=pastReason(e,now), kind=recruitingKind(e), app=byId.get(e.applicationId);
      return <article className="panel event-card" key={e.id}>
        <div className="event-top"><div className="company-avatar">{(e.company||app?.company||'?').slice(0,2).toUpperCase()}</div><div className="event-title"><h2>{e.company||app?.company||'Recruiting follow-up'}</h2><p>{e.role||app?.role||'Role not matched'}</p>{app&&<small className="quiet">{app.sheet}</small>}</div><span className="quiet">Received {time(e.receivedAt)}</span></div>
        <div className="inline-tags"><span className={'badge '+e.format}>{e.assessmentType==='take_home'?'Take-home assignment':recruitingLabels[kind]}</span><span className={'badge '+(reasons.length?'action_required':'submitted')}>{reasons.length?'Needs review':'Application matched'}</span><span className="badge unknown">{e.state||'invited'}</span>{past&&<span className="badge closed">{past}</span>}</div>
        <h3 className="email-subject">{e.subject}</h3>{e.excerpt&&<blockquote>{e.excerpt}</blockquote>}{e.reason&&<p className="event-reason">{e.reason}</p>}
        {!!reasons.length&&<p className="date-note">{reasons.join(' · ')}</p>}
        {e.scheduledAt&&<p className="date-note">Appointment: {time(e.scheduledAt)}{e.endsAt&&' – '+time(e.endsAt)}</p>}
        {!e.scheduledAt&&e.endsAt&&<p className="date-note">Ends: {time(e.endsAt)}</p>}
        {e.dueAt&&<p className="date-note">Deadline: {time(e.dueAt)}</p>}{e.dateNote&&<p className="date-note">{e.dateNote}</p>}
        <div className="event-footer"><div>{e.messageId&&<a className="text-button" href={'https://mail.google.com/mail/u/0/#all/'+encodeURIComponent(e.messageId)} target="_blank" rel="noreferrer">Open source email ↗</a>}</div><div><button className="secondary compact" onClick={()=>onReview(e)}>Review record</button>{liveReady(e,now)&&<button className="primary compact" onClick={()=>onPractice(e)}>Prepare & practice</button>}</div></div>
      </article>;
    })}{!rows.length&&<section className="panel recruiting-empty"><h2>No items in this view</h2><p>Add a reviewed recruiting email, or check another filter or campaign.</p></section>}</div>
  </>;
}

export const recruitingStates=['received','invited','scheduled','completed','canceled','rejected','closed','expired'];
export function recruitingDateError(form) {
  for(const key of ['receivedAt','scheduledAt','endsAt','dueAt']) {
    if(form[key]&&(!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:\d\d)$/.test(form[key])||!Number.isFinite(Date.parse(form[key]))))return 'Use ISO date and time with Z or an explicit timezone offset. Keep unclear wording in Date note.';
  }
  if(form.scheduledAt&&form.endsAt&&Date.parse(form.endsAt)<Date.parse(form.scheduledAt))return 'The end time must be at or after the appointment start.';
  return '';
}
export function RecruitingEventFields({form, setForm}) {
  const update=(key,value)=>setForm(f=>({...f,[key]:value}));
  return <>
    <div className="form-columns"><label className="field">Format<select value={form.format} onChange={e=>{const format=e.target.value;setForm(f=>({...f,format,stage:format==='live'?(f.stage||''):'',assessmentType:format==='assessment'?f.assessmentType:''}));}}>{[['unknown','Unclear · needs review'],['assessment','OA / assessment'],['recorded','Recorded / one-way interview'],['automated','Automated / AI interview'],['live','Human live interview'],['other','Receipt / result / other update']].map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
    <label className="field">State<select value={form.state} onChange={e=>update('state',e.target.value)}>{recruitingStates.map(s=><option key={s} value={s}>{s}</option>)}</select></label></div>
    {form.format==='live'&&<label className="field">Human interview stage<select value={form.stage||''} onChange={e=>update('stage',e.target.value)}><option value="">Not separately recorded · review email wording</option><option value="phone_screen">Phone / recruiter screen</option><option value="interview">Technical / video / onsite interview</option></select></label>}
    {form.format==='assessment'&&<label className="check-field"><input type="checkbox" checked={form.assessmentType==='take_home'} onChange={e=>update('assessmentType',e.target.checked?'take_home':'')}/>The actual instructions explicitly describe a take-home project.</label>}
    <div className="form-columns">{[['receivedAt','Received at'],['scheduledAt','Appointment start'],['endsAt','Appointment end'],['dueAt','Deadline']].map(([key,label])=><label className="field" key={key}>{label}<input value={form[key]||''} onChange={e=>update(key,e.target.value)} placeholder="2027-01-15T10:00:00-08:00"/></label>)}</div>
    <label className="field">Date note<textarea rows={2} value={form.dateNote||''} onChange={e=>update('dateNote',e.target.value)} placeholder="Keep unclear dates or timezone wording here; do not guess an instant."/></label>
    <p className="analytics-note">Only mark completed with actual confirmation. A passed date or invitation alone does not prove completion. A confirmed, matched take-home invitation creates its brief only.</p>
  </>;
}
