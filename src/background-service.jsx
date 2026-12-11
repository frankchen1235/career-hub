import React, {useEffect, useRef, useState} from 'react';

const labels = {running: 'Running in the background', registered: 'Login service registered', not_installed: 'Not enabled yet', unsupported: 'macOS installation only', conflict: 'Another installation needs review', unknown: 'Status needs checking'};
function Command({title, value}) {
  const [copied,setCopied] = useState(false), [error,setError] = useState(''), input = useRef(null);
  return <div className="background-command"><div><strong>{title}</strong><button type="button" className="secondary compact" onClick={async()=>{
    try {await navigator.clipboard.writeText(value);setCopied(true);setError('');} catch {input.current?.focus();input.current?.select();setError('Select and copy the command below.');}
  }}>{copied?'Copied ✓':'Copy command'}</button></div><textarea ref={input} aria-label={title} value={value} readOnly rows={3} spellCheck={false}/><span className="quiet" role="status">{error}</span></div>;
}
export function BackgroundServiceCard({request}) {
  const [status,setStatus] = useState(null), [error,setError] = useState(''), [busy,setBusy] = useState(false);
  async function refresh() {
    setBusy(true);setError('');
    try {setStatus(await request('/api/background-service'));} catch(e) {setError(e.message);} finally {setBusy(false);}
  }
  useEffect(()=>{let active=true;request('/api/background-service').then(s=>{if(active)setStatus(s);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[request]);
  return <section className="panel background-service"><div className="panel-heading"><div><h2>Run Career Hub at login</h2><p>Keep your local workspace available after closing Terminal.</p></div><button type="button" className="secondary compact" disabled={busy} onClick={refresh}>{busy?'Checking…':'Check status'}</button></div>
    <div className="settings-content">{error&&<p className="alert error" role="alert">{error}</p>}
    {!status&&!error&&<p className="quiet" role="status">Checking the background service…</p>}
    {status&&<><p role="status"><span className="soft-label">{labels[status.state]}</span></p>{status.message&&<p className="quiet">{status.message}</p>}
      {status.supported?<><p>On macOS, a one-time installation starts Career Hub when you sign in and restarts it if it exits. After successful installation you can close Terminal and open <a href={status.url}>{status.url}</a>.</p>
      {status.commands&&<>{status.state!=='running'&&<><ol><li>Copy the install command below and run it once in Terminal. It uses this program and your selected data folder.</li><li>Wait for “installed and verified successfully”, then click Check status here.</li><li>Close Terminal. Career Hub will stay available and start again at your next Mac sign-in.</li></ol><Command title="Enable login startup" value={status.commands.install}/><p className="quiet">You can also double-click {status.installerName} in the project folder. The webpage does not change login settings by itself.</p></>}
      <details><summary>Manage the background service</summary>{[['status','Check service status'],['restart','Rebuild and restart after updates'],['uninstall','Disable login startup']].map(([key,title])=><Command key={key} title={title} value={status.commands[key]}/>)}</details></>}
      <p className="quiet">The Mac must be awake and you must be signed in. Keep the program and data folders in place; reinstall after moving the program. Uninstalling the service keeps your applications and PDFs.</p></>:<p>Automatic background installation is currently available on macOS. On this system, keep the Terminal running <code>npm start</code> open while using Career Hub.</p>}
    </>}
    </div></section>;
}
