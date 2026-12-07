import {JOB_CATEGORY_LABELS, resumeDirectionLabel, isActiveResume} from '../shared/job-categories.mjs';
import {ResumeDirections} from './resume-directions.jsx';
import React, {useEffect, useRef, useState} from 'react';
import {fileBase64} from './local-workspace.jsx';
import {ROLE_CATEGORIES, WORK_ARRANGEMENTS, EXPERIENCE_LEVELS, profileFields, validateProfile, validatePreferences} from '../shared/candidate-settings.mjs';
import {validateSettings} from '../shared/workspace-settings.mjs';

const steps = [['Your space', 'Choose where your data lives'], ['About you', 'Add your application details'], ['Your resumes', 'Keep the right versions ready'], ['Your search', 'Make this workspace yours']];
const roles = JOB_CATEGORY_LABELS;
const split = text => [...new Set(text.split('\n').map(s => s.trim()).filter(Boolean))];
const optionalNumber = text => text === '' ? null : Number(text);
const triValue = value => value === null ? '' : String(value);
const parseTri = value => value === '' ? null : value === 'true';
function TriSelect({label, value, onChange}) {return <label className="field">{label}<select value={triValue(value)} onChange={e => onChange(parseTri(e.target.value))}><option value="">Not specified</option><option value="true">Yes</option><option value="false">No</option></select></label>;}
function Choices({label, options, selected, onChange, names = {}}) {
  return <fieldset className="setup-choices"><legend>{label}</legend><div>{options.map(value => <label key={value} className={selected.includes(value) ? 'setup-choice chosen' : 'setup-choice'}><input type="checkbox" checked={selected.includes(value)} onChange={e => onChange(e.target.checked ? [...selected, value] : selected.filter(s => s !== value))}/>{names[value] || value}</label>)}</div></fieldset>;
}
export function Onboarding({initial, request, onComplete, onClose}) {
  const [status, setStatus] = useState(initial), [step, setStep] = useState(0), [directory, setDirectory] = useState(initial.dataDirectory);
  const candidate = initial.candidate;
  const [profile, setProfile] = useState(() => profileFields(candidate?.profile || {}));
  const [links, setLinks] = useState(() => (candidate?.profile?.candidate?.links || []).join('\n'));
  const [preferences, setPreferences] = useState(() => ({roleCategories: [], jobTitles: [], locations: [], experienceLevels: [], workArrangements: [], maxPostingAgeHours: null, willingToRelocate: null, travelPercentLimit: null, salaryExpectation: null, ...candidate?.preferences?.search}));
  const [titles, setTitles] = useState(() => (candidate?.preferences?.search?.jobTitles || []).join('\n'));
  const [locations, setLocations] = useState(() => (candidate?.preferences?.search?.locations || []).join('\n'));
  const [settings, setSettings] = useState(() => {
    const s = initial.settings;
    return {workspaceName: s?.workspaceName || 'My workspace', timeZone: s?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', region: s?.region || '', campaigns: s?.campaigns || ['Job search'], activeCampaign: s?.activeCampaign || 'Job search'};
  });
  const [directions, setDirections] = useState([]), [resumes, setResumes] = useState(initial.resumes || []);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [saved, setSaved] = useState('');
  const [folders, setFolders] = useState(null), [browsing, setBrowsing] = useState(false), [newFolder, setNewFolder] = useState('CareerHubData');
  const titleRef = useRef(null), pending = useRef(null), uploadPending = useRef(null), fileRef = useRef(null);
  useEffect(() => {titleRef.current?.focus();}, [step]);
  const profileChange = (key, value) => setProfile(p => ({...p, [key]: value}));
  const preferenceChange = (key, value) => setPreferences(p => ({...p, [key]: value}));
  async function run(fn) {
    if (busy) return;
    setBusy(true); setError(''); setSaved('');
    try {await fn();} catch (e) {setError(e.message);} finally {setBusy(false);}
  }
  async function browse(value) {
    setBrowsing(true); setError('');
    try {setFolders(await request('/api/onboarding/directories' + (value ? '?path=' + encodeURIComponent(value) : '')));}
    catch (e) {setError(e.message);} finally {setBrowsing(false);}
  }
  async function saveCandidate(fields) {
    const p = {expectedVersion: status.candidate?.version || 0, expectedFingerprint: status.candidate?.fingerprint, ...fields};
    const signature = JSON.stringify(p);
    if (pending.current?.signature !== signature) pending.current = {signature, requestId: crypto.randomUUID()};
    await request('/api/candidate-settings', {...p, requestId: pending.current.requestId});
    const next = await request('/api/onboarding');
    setStatus(next); pending.current = null;
    return next;
  }
  async function next(e) {
    e.preventDefault();
    await run(async () => {
      if (step === 0) {
        if (status.legacyData) throw Error('This installation has older data. Follow the migration instructions before creating a new workspace.');
        const nextStatus = await request('/api/onboarding/start', {dataDirectory: directory.trim()});
        setStatus(nextStatus); setDirectory(nextStatus.dataDirectory); setFolders(null);
        if (nextStatus.locationWarning) throw Error(nextStatus.locationWarning);
        setStep(1);
      } else if (step === 1) {
        const fields = validateProfile({...profile, links: split(links)});
        await saveCandidate({profile: fields}); setStep(2);
      } else if (step === 2) setStep(3);
      else {
        const fields = validatePreferences({...preferences, jobTitles: split(titles), locations: split(locations)});
        const workspace = validateSettings(settings);
        // Remember the selected root before marking setup complete; retries are safe.
        await request('/api/onboarding/remember', {});
        await saveCandidate({preferences: fields, settings: workspace, expectedSettingsVersion: status.settings._version, completeOnboarding: true});
        await onComplete();
      }
    });
  }
  async function upload(file) {
    await run(async () => {
      if(!directions.length) throw Error('Choose at least one resume direction before uploading.');
      const base64 = await fileBase64(file), signature = JSON.stringify({base64, directions, name: file.name});
      if (uploadPending.current?.signature !== signature) uploadPending.current = {signature, requestId: crypto.randomUUID()};
      const result = await request('/api/resumes/add', {requestId: uploadPending.current.requestId, directions, name: file.name, base64});
      const nextStatus = await request('/api/onboarding'); setStatus(nextStatus); setResumes(nextStatus.resumes);
      uploadPending.current = null; setDirections([]);
      setSaved(result.duplicate ? isActiveResume(result) ? 'This PDF is already registered. Its existing labels are preserved; edit them from Resumes.' : 'This PDF is archived or recently deleted. Restore it from Resumes after setup.' : file.name + ' is saved and ready.');
      if (fileRef.current) fileRef.current.value = '';
    });
  }
  async function reloadSaved() {
    await run(async () => {
      const nextStatus = await request('/api/onboarding'); setStatus(nextStatus);
      setProfile(profileFields(nextStatus.candidate.profile)); setLinks((nextStatus.candidate.profile.candidate?.links || []).join('\n'));
      const search = nextStatus.candidate.preferences.search || {};
      setPreferences(p => ({...p, ...search})); setTitles((search.jobTitles || []).join('\n')); setLocations((search.locations || []).join('\n'));
      const {workspaceName, timeZone, region, campaigns, activeCampaign} = nextStatus.settings;
      setSettings({workspaceName, timeZone, region, campaigns, activeCampaign}); pending.current = null;
      setSaved('Loaded the latest saved profile and preferences.');
    });
  }
  const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['UTC', 'America/Los_Angeles', 'Europe/London', 'Asia/Shanghai'];
  const descriptions = ["A quiet place for your next chapter. Your applications, resumes and notes stay together on this computer.", 'Add the details you want available when preparing applications. You can leave anything blank and update it later.', 'Add one resume or a few versions for different roles. Each PDF keeps its own version, so you always know what you submitted.', 'Choose the opportunities you want to explore. You can change these preferences as your search evolves.'];
  return <div className="setup-shell">
    <aside className="setup-sidebar">
      <a href="#" className="brand" onClick={e => e.preventDefault()}><span className="brand-mark">ch</span>career<span className="brand-light">hub</span><span className="brand-period">.</span></a>
      <div className="setup-intro"><span className="setup-kicker">A FRESH START</span><h1>Your next chapter,<br/>all in one place.</h1><p>A little setup now.<br/>More room to focus on what’s next.</p></div>
      <ol className="setup-steps" aria-label="Setup progress">{steps.map(([title, description], index) => <li key={title} className={step === index ? 'current' : step > index ? 'done' : ''} aria-current={step === index ? 'step' : undefined}><span className="setup-step-number">{step > index ? '✓' : index + 1}</span><div><strong>{title}</strong><small>{description}</small></div></li>)}</ol>
      <div className="setup-local-note"><span aria-hidden="true">↳</span><div><strong>Yours, on your computer.</strong><p>Your profile and PDFs stay in the folder you choose. No cloud account is needed.</p></div></div>
    </aside>
    <main className="setup-main"><div className="setup-topline"><span>WELCOME TO CAREER HUB</span>{onClose && <button type="button" className="text-button" onClick={onClose} disabled={busy}>Back to workspace</button>}<span>{step + 1} of 4</span></div>
      <form className="setup-form" onSubmit={next} aria-busy={busy}>
        <div className="setup-heading"><span className="setup-kicker">{['MAKE YOURSELF AT HOME', 'THE BASICS', 'READY FOR THE RIGHT ROLE', 'SET YOUR DIRECTION'][step]}</span><h2 ref={titleRef} tabIndex={-1}>{['Start with your space.', 'Let’s get to know you.', 'Bring your experience.', 'What comes next?'][step]}</h2><p>{descriptions[step]}</p></div>
        {error && <div className="alert error" role="alert"><span>{error}</span>{/changed elsewhere|settings changed/i.test(error) && <button type="button" className="secondary compact" onClick={reloadSaved}>Reload saved details</button>}</div>}
        {saved && <p className="alert success" role="status">{saved}</p>}
        <fieldset className="setup-fields" disabled={busy}>
        {step === 0 && <>
          <div className="setup-folder-card"><span className="setup-folder-icon" aria-hidden="true">▱</span><div><strong>Your workspace folder</strong><p>Applications, profile, resumes and automatic backups live here.</p></div><span className="soft-label">Local storage</span></div>
          <label className="field">Data folder<input value={directory} onChange={e => {setDirectory(e.target.value); setFolders(null);}} readOnly={status.directoryLocked} spellCheck={false} required aria-describedby="setup-folder-help"/></label>
          <p className="quiet" id="setup-folder-help">{status.initialized ? 'Your existing workspace is open. This guide keeps its data folder and records in place.' : status.directoryLocked ? 'This launch uses a data folder selected when the app was started.' : 'Use the recommended location, browse to an empty folder, or enter a new absolute folder path.'}</p>
          {!status.directoryLocked && <div className="setup-folder-actions"><button type="button" className="secondary" onClick={() => browse()} disabled={browsing}>{browsing ? 'Opening folders…' : 'Browse folders'}</button><button type="button" className="text-button" onClick={() => {setDirectory(status.defaultDirectory); setFolders(null);}}>Use recommended location</button></div>}
          {folders && <section className="setup-browser" aria-label="Choose a workspace folder"><div className="setup-browser-toolbar"><button type="button" className="secondary compact" onClick={() => browse(folders.parent)} disabled={browsing || folders.parent === folders.directory}>↑ Up</button><button type="button" className="text-button" onClick={() => browse(folders.home)} disabled={browsing}>Home</button><code>{folders.directory}</code></div><div className="setup-folder-list">{folders.folders.length ? folders.folders.map(folder => <button type="button" key={folder.path} onClick={() => browse(folder.path)} disabled={browsing}><span aria-hidden="true">▱</span>{folder.name}<span aria-hidden="true">›</span></button>) : <p className="quiet">No subfolders here.</p>}</div><div className="setup-new-folder"><label className="field">New folder here<input value={newFolder} onChange={e => setNewFolder(e.target.value)} placeholder="CareerHubData" maxLength={120}/></label><button type="button" className="secondary" disabled={browsing || !newFolder.trim() || /^[. ]|[. ]$|[\\/:\u0000-\u001f]/.test(newFolder) || ['.', '..'].includes(newFolder)} onClick={() => {const sep = folders.separator || '/'; setDirectory(folders.directory.replace(/[\\/]$/, '') + sep + newFolder.trim()); setFolders(null);}}>Choose new folder</button></div><p className="quiet">The folder is created when you continue.</p><div className="setup-folder-actions"><button type="button" className="secondary" disabled={browsing} onClick={() => {setDirectory(folders.directory); setFolders(null);}}>Use this folder</button><button type="button" className="text-button" onClick={() => setFolders(null)}>Cancel</button></div></section>}
          {status.legacyData && <p className="alert error" role="alert">This installation contains older data. Follow the storage migration instructions before continuing. Your files have not been changed.</p>}
          <div className="setup-assurance"><strong>A home for your data, separate from the app.</strong><p>Updating Career Hub keeps your workspace intact. Existing folders with data are never overwritten. Back up this folder to keep an extra copy.</p></div>
        </>}
        {step === 1 && <>
          <div className="form-columns"><label className="field">Full name<input autoComplete="name" value={profile.fullName} onChange={e => profileChange('fullName', e.target.value)} maxLength={300} placeholder="Your name"/></label><label className="field">Email<input autoComplete="email" type="email" value={profile.email} onChange={e => profileChange('email', e.target.value)} maxLength={300} placeholder="you@example.test"/></label></div>
          <div className="form-columns"><label className="field">Phone <span className="quiet">(optional)</span><input autoComplete="tel" type="tel" value={profile.phone} onChange={e => profileChange('phone', e.target.value)} maxLength={300}/></label><label className="field">Current location<input autoComplete="address-level2" value={profile.location} onChange={e => profileChange('location', e.target.value)} maxLength={300} placeholder="City, region, country"/></label></div>
          <label className="field">LinkedIn, portfolio or other links<textarea rows={3} value={links} onChange={e => setLinks(e.target.value)} placeholder="One complete URL per line"/></label>
          <details className="setup-optional"><summary>Work authorization & availability <span className="quiet">Optional</span></summary><div className="form-columns"><label className="field">Country of work authorization<input value={profile.country} onChange={e => profileChange('country', e.target.value)} maxLength={300}/></label><label className="field">Authorization status<input value={profile.authorizationStatus} onChange={e => profileChange('authorizationStatus', e.target.value)} maxLength={300} placeholder="In your own words"/></label><TriSelect label="Will you need sponsorship?" value={profile.requiresSponsorship} onChange={v => profileChange('requiresSponsorship', v)}/><label className="field">Earliest start date<input type="date" value={profile.earliestStartDate} onChange={e => profileChange('earliestStartDate', e.target.value)}/></label></div><p className="quiet">Only enter confirmed facts. Blank answers stay unspecified.</p></details>
          <p className="quiet">You can continue with these fields blank. Your resume can provide more background when you connect an agent.</p>
        </>}
        {step === 2 && <>
          <ResumeDirections value={directions} onChange={setDirections} disabled={busy}/>
          <p className="quiet">Select at least one direction to enable PDF upload.</p><label className="setup-upload"><span className="setup-upload-symbol" aria-hidden="true">↑</span><strong>Choose a resume PDF</strong><span>PDF up to 6 MB · add as many versions as you need</span><input ref={fileRef} type="file" disabled={busy || !directions.length} accept="application/pdf,.pdf" onChange={e => {const file = e.target.files?.[0]; if (file) upload(file);}}/></label>
          {resumes.length > 0 && <div className="setup-resumes" aria-label="Saved resumes">{resumes.map(resume => <div key={resume.id}><span className="setup-file-symbol" aria-hidden="true">✓</span><div><strong>{resume.name}</strong><small>{resumeDirectionLabel(resume)} · version {resume.version}</small></div><a href={'/api/file?path=' + encodeURIComponent(resume.path)}>View PDF ↗</a></div>)}</div>}
          <div className="setup-assurance"><strong>Not ready with a resume?</strong><p>You can continue now and add one from Resumes whenever you’re ready. Every uploaded version is preserved.</p></div>
        </>}
        {step === 3 && <>
          <div className="form-columns"><label className="field">Workspace name<input value={settings.workspaceName} onChange={e => setSettings(s => ({...s, workspaceName: e.target.value}))} maxLength={100} required/></label>{status.settings._version === 0 && status.settings.campaigns.length === 1 && !status.candidate?.onboarding?.completedAt ? <label className="field">Name your job search<input value={settings.activeCampaign} maxLength={80} onChange={e => {const label = e.target.value; setSettings(s => ({...s, activeCampaign: label, campaigns: [...new Set([...status.settings.campaigns, label])]}));}} required/></label> : <label className="field">Default job search<select value={settings.activeCampaign} onChange={e => setSettings(s => ({...s, activeCampaign: e.target.value}))}>{settings.campaigns.map(c => <option key={c}>{c}</option>)}</select></label>}</div>
          <div className="form-columns"><label className="field">Time zone<input list="setup-zones" value={settings.timeZone} onChange={e => setSettings(s => ({...s, timeZone: e.target.value}))} required/><datalist id="setup-zones">{[...new Set(['UTC', ...zones])].map(z => <option key={z} value={z}/>)}</datalist></label><label className="field">Region<input value={settings.region} onChange={e => setSettings(s => ({...s, region: e.target.value}))} maxLength={120} placeholder="Optional"/></label></div>
          <Choices label="Roles you’re exploring" options={ROLE_CATEGORIES} names={roles} selected={preferences.roleCategories} onChange={v => preferenceChange('roleCategories', v)}/>
          <div className="form-columns"><label className="field">Target job titles<textarea rows={3} value={titles} onChange={e => setTitles(e.target.value)} placeholder="One title per line"/></label><label className="field">Preferred locations<textarea rows={3} value={locations} onChange={e => setLocations(e.target.value)} placeholder="One city or region per line"/></label></div>
          <Choices label="Work arrangements" options={WORK_ARRANGEMENTS} selected={preferences.workArrangements} onChange={v => preferenceChange('workArrangements', v)}/>
          <Choices label="Experience levels" options={EXPERIENCE_LEVELS} selected={preferences.experienceLevels} onChange={v => preferenceChange('experienceLevels', v)}/>
          <details className="setup-optional"><summary>More search preferences <span className="quiet">Optional</span></summary><div className="form-columns"><TriSelect label="Open to relocation?" value={preferences.willingToRelocate} onChange={v => preferenceChange('willingToRelocate', v)}/><label className="field">Maximum posting age (hours)<input type="number" min="0" max="8760" value={preferences.maxPostingAgeHours ?? ''} onChange={e => preferenceChange('maxPostingAgeHours', optionalNumber(e.target.value))} placeholder="No limit specified"/></label><label className="field">Maximum travel (%)<input type="number" min="0" max="100" value={preferences.travelPercentLimit ?? ''} onChange={e => preferenceChange('travelPercentLimit', optionalNumber(e.target.value))}/></label><label className="field">Salary expectation<input value={preferences.salaryExpectation || ''} maxLength={300} onChange={e => preferenceChange('salaryExpectation', e.target.value)} placeholder="Amount, currency and pay period"/></label></div></details>
          <div className="setup-assurance"><strong>Your preferences, your decisions.</strong><p>Saving your profile does not authorize applications or connect a mailbox. You stay in control of what an agent does.</p></div>
        </>}
        </fieldset>
        <div className="setup-footer"><div>{step > 0 && <button type="button" className="text-button" disabled={busy} onClick={() => {setStep(s => s - 1); setError(''); setSaved('');}}>← Back</button>}</div><button type="submit" className="primary" disabled={busy || status.legacyData}>{busy ? 'Saving…' : step === 3 ? 'Open my workspace →' : step === 2 && !resumes.length ? 'Continue without a resume →' : 'Continue →'}</button></div>
      </form><div className="setup-bottom-note">LOCAL FIRST. BUILT AROUND YOU.</div>
    </main>
  </div>;
}
