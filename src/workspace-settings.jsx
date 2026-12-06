import React, {createContext, useContext, useEffect, useRef, useState} from 'react';
import {LEGACY_TIME_ZONE, validateSettings, formatWorkspaceDate} from '../shared/workspace-settings.mjs';

export const WorkspaceTimeContext = createContext(LEGACY_TIME_ZONE);
export function useWorkspaceTime() {
  const timeZone = useContext(WorkspaceTimeContext);
  return {timeZone, date: (value, long = false) => formatWorkspaceDate(value, timeZone, {long}), timestamp: value => formatWorkspaceDate(value, timeZone, {time: true})};
}
const editable = ({workspaceName, timeZone, region, campaigns, activeCampaign}) => ({workspaceName, timeZone, region, campaigns: [...campaigns], activeCampaign});
export function WorkspaceSettingsForm({settings, dataDirectory, onSave}) {
  const [draft, setDraft] = useState(() => editable(settings));
  const [version, setVersion] = useState(settings._version);
  const [dirty, setDirty] = useState(false), [campaign, setCampaign] = useState('');
  const [saving, setSaving] = useState(false), [error, setError] = useState('');
  const pending = useRef(null);
  const changedElsewhere = settings._version !== version;
  useEffect(() => {
    if (!dirty) {setDraft(editable(settings)); setVersion(settings._version);}
  }, [settings._version, dirty]);
  const update = (key, value) => {setDraft(d => ({...d, [key]: value})); setDirty(true); setError('');};
  function reload() {setDraft(editable(settings)); setVersion(settings._version); setDirty(false); setCampaign(''); setError(''); pending.current = null;}
  function addCampaign() {
    try {
      const next = {...draft, campaigns: [...draft.campaigns, campaign.trim()], activeCampaign: campaign.trim()};
      validateSettings(next); setDraft(next); setCampaign(''); setDirty(true); setError('');
    } catch (e) {setError(e.message);}
  }
  async function save(e) {
    e.preventDefault(); if (saving || changedElsewhere) return;
    setError('');
    try {
      const fields = validateSettings(draft);
      const signature = JSON.stringify({settings: fields, expectedVersion: version});
      if (pending.current?.signature !== signature) pending.current = {signature, requestId: crypto.randomUUID()};
      setSaving(true);
      const result = await onSave({requestId: pending.current.requestId, expectedVersion: version, settings: fields});
      setDraft(editable(result.settings)); setVersion(result.settings._version); setDirty(false); pending.current = null;
    } catch (e) {setError(e.message);} finally {setSaving(false);}
  }
  const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['America/Los_Angeles', 'America/New_York', 'Europe/London', 'Asia/Shanghai', 'UTC'];
  return <form className="panel workspace-settings" onSubmit={save}>
    <div className="panel-heading"><div><h2>Workspace settings</h2><p>Settings are shared by this webpage, the local API and connected agents.</p></div><span className="soft-label">Revision {version}</span></div>
    <div className="settings-content">
      {error && <p className="alert error" role="alert">{error}</p>}
      {changedElsewhere && <div className="alert neutral" role="status"><span>Settings changed in another tab or process. Your draft is retained. Reload the saved settings before editing again.</span><button type="button" className="secondary compact" onClick={reload}>Reload saved settings</button></div>}
      <label className="field">Workspace name<input value={draft.workspaceName} onChange={e => update('workspaceName', e.target.value)} maxLength={100} required/></label>
      <div className="form-columns">
        <label className="field">Time zone<input list="workspace-time-zones" value={draft.timeZone} onChange={e => update('timeZone', e.target.value)} placeholder="Europe/London" required/><datalist id="workspace-time-zones">{[...new Set(['UTC', ...zones])].map(z => <option key={z} value={z}/>)}</datalist></label>
        <label className="field">Region<input value={draft.region} onChange={e => update('region', e.target.value)} placeholder="Optional, for example United Kingdom" maxLength={120}/></label>
      </div>
      <p className="quiet">Region describes your workspace. It does not supply work-authorization answers or job eligibility.</p>
      <p className="settings-preview">Time preview: {(() => {try {return formatWorkspaceDate(new Date().toISOString(), draft.timeZone, {long: true, time: true});} catch {return 'Choose a valid time zone';}})()}<br/><small>Application calendar dates stay unchanged when the time zone changes.</small></p>
      <label className="field">Default campaign<select value={draft.activeCampaign} onChange={e => update('activeCampaign', e.target.value)}>{draft.campaigns.map(c => <option key={c} value={c}>{c}</option>)}</select></label>
      <p className="quiet">New manual records use this default unless you select another campaign. Existing applications keep their original campaign.</p>
      <div className="settings-campaigns" aria-label="Registered campaigns">{draft.campaigns.map(c => <span className="soft-label" key={c}>{c}{!settings.campaigns.includes(c) && <button className="text-button" type="button" aria-label={'Remove unsaved campaign ' + c} onClick={() => {const campaigns = draft.campaigns.filter(x => x !== c); setDraft(d => ({...d, campaigns, activeCampaign: d.activeCampaign === c ? campaigns[0] : d.activeCampaign})); setDirty(true);}}>×</button>}</span>)}</div>
      <div className="settings-add-campaign"><label className="field">New campaign name<input value={campaign} onChange={e => setCampaign(e.target.value)} maxLength={80} placeholder="For example 2027 spring"/></label><button type="button" className="secondary" disabled={!campaign.trim() || saving} onClick={addCampaign}>Add campaign</button></div>
      <p className="quiet">Campaign names are preserved once saved. Adding a campaign does not move applications, resume files or attachments. Click Save settings to commit your changes.</p>
      <dl className="provenance"><div><dt>User data directory</dt><dd><code>{dataDirectory}</code></dd></div></dl>
      <div className="modal-actions"><button type="button" className="secondary" disabled={saving} onClick={reload}>Discard draft</button><button className="primary" disabled={saving || !dirty || changedElsewhere}>{saving ? 'Saving…' : 'Save settings'}</button></div>
    </div>
  </form>;
}
