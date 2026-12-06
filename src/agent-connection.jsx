import React, {useEffect, useRef, useState} from 'react';

const steps = ['Choose your agent', 'Check your workspace', 'Add the template & tools', 'Verify the connection', 'Start with a task'];
const stateLabel = {not_configured: 'Not connected yet', waiting: 'Waiting for agent check', expired: 'Check expired', stale: 'Configuration changed', verified: 'Workspace readback verified'};
const time = (value, timeZone) => value ? new Intl.DateTimeFormat(undefined, {dateStyle: 'medium', timeStyle: 'short', ...(timeZone ? {timeZone} : {})}).format(new Date(value)) : 'Not checked';
const handoff = 'I use Career Hub on my own computer. This cloud-only session has no local executor or bridge to it. Help me research and prepare a candidate handoff for my local agent to review and deduplicate. Do not claim access to my localhost, resumes, mailbox or application records. Do not submit applications. Ask me for any missing facts.';
async function copyText(text) {await navigator.clipboard.writeText(text);}
function CopyBlock({label, text, note}) {
  const [copied, setCopied] = useState(false), [error, setError] = useState(''), ref = useRef(null);
  useEffect(() => {setCopied(false); setError('');}, [text]);
  return <section className="agent-copy"><div className="agent-copy-heading"><strong>{label}</strong><button type="button" className="secondary compact" onClick={async () => {try {await copyText(text); setCopied(true); setError('');} catch {setError('Select and copy the text below.'); ref.current?.focus(); ref.current?.select();}}}>{copied ? 'Copied ✓' : 'Copy'}</button></div>{note && <p>{note}</p>}<textarea ref={ref} aria-label={label} value={text} readOnly spellCheck={false} rows={Math.min(10, Math.max(2, text.split('\n').length + 1))}/><span className="quiet" role="status">{error || (copied ? 'Copied to clipboard.' : '')}</span></section>;
}
function CapabilityTable({capabilities = {}}) {
  return <div className="agent-capabilities"><table><caption>Host capabilities · reported separately from the Career Hub connection</caption><thead><tr><th>Capability</th><th>Status</th><th>Evidence</th></tr></thead><tbody>{[['browser', 'Job-site browser'], ['uploads', 'Resume uploads'], ['mailbox', 'Mailbox access']].map(([key, title]) => {
    const item = capabilities[key] || {state: 'unknown'};
    return <tr key={key}><th scope="row">{title}</th><td><span className={'agent-capability ' + item.state}>{item.state === 'available' ? 'Agent reports available' : item.state === 'unavailable' ? 'Agent reports unavailable' : 'Not checked'}</span></td><td>{item.tool && <code>{item.tool}</code>}{item.note && <p>{item.note}</p>}{!item.tool && !item.note && <span className="quiet">No tool inventory report yet.</span>}</td></tr>;
  })}</tbody></table><p className="quiet">Tool inventory is reported by your agent. Career Hub does not independently test those accounts or perform external actions.</p></div>;
}
export function AgentConnectionCard({request, onOpen}) {
  const [status, setStatus] = useState(null), [error, setError] = useState('');
  useEffect(() => {let active = true; request('/api/agent-connection').then(value => {if (active) setStatus(value);}).catch(e => {if (active) setError(e.message);}); return () => {active = false;};}, [request]);
  return <section className="panel agent-connect-card"><div><span className="eyebrow">BRING YOUR OWN AGENT</span><h2>Your workflow. Your accounts.</h2><p>Use the public Career Hub job-search template with local Codex or another local MCP host.</p><div className="agent-connection-line"><span className={'agent-status-dot ' + (status?.connection.state || '')}/><strong>{status ? stateLabel[status.connection.state] : error ? 'Connection status unavailable' : 'Checking the local workspace…'}</strong>{status?.connection.verifiedAt && <span>Last verified {time(status.connection.verifiedAt,status.settings.timeZone)}</span>}</div>{error && <p className="error-text" role="alert">{error}</p>}</div><button className="primary" onClick={onOpen}>{status?.connection.state === 'verified' ? 'Review agent setup' : 'Connect your agent'}<span aria-hidden="true">↗</span></button></section>;
}
export function AgentConnectionWizard({request, onClose, onProfile, onResumes}) {
  const [step, setStep] = useState(0), [host, setHost] = useState('codex'), [template, setTemplate] = useState('public');
  const [status, setStatus] = useState(null), [plan, setPlan] = useState(null), [check, setCheck] = useState(null), [project, setProject] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [pollError, setPollError] = useState(''), [configTab, setConfigTab] = useState('fields');
  const dialog = useRef(null), heading = useRef(null), pending = useRef(null), previouslyFocused = useRef(null);
  useEffect(() => {
    previouslyFocused.current = document.activeElement; const oldOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => {document.body.style.overflow = oldOverflow; previouslyFocused.current?.focus?.();};
  }, []);
  useEffect(() => {heading.current?.focus(); dialog.current?.scrollTo({top: 0});}, [step]);
  useEffect(() => {let active = true; request('/api/agent-connection').then(value => {if (active) {setStatus(value); setProject(value.runtime.appRoot);}}).catch(e => {if (active) setError(e.message);}); return () => {active = false;};}, [request]);
  useEffect(() => {
    if (step < 3 || !check) return;
    let active = true, reading = false;
    async function refresh() {
      if (reading || document.hidden) return; reading = true;
      try {const next = await request('/api/agent-connection'); if (active) {setStatus(next); setPollError('');}}
      catch (e) {if (active) setPollError(e.message);} finally {reading = false;}
    }
    const timer = setInterval(refresh, 2500); window.addEventListener('focus', refresh);
    return () => {active = false; clearInterval(timer); window.removeEventListener('focus', refresh);};
  }, [step >= 3, check?.connection.id, request]);
  async function run(fn) {if (busy) return; setBusy(true); setError(''); try {await fn();} catch (e) {setError(e.message);} finally {setBusy(false);}}
  async function refresh() {const next = await request('/api/agent-connection'); setStatus(next); setPollError(''); return next;}
  async function generatePlan() {const result = await request('/api/agent-connection/plan', {host, template, projectDirectory: project}); setPlan(result); return result;}
  async function createCheck() {
    const signature = JSON.stringify({host, template, projectDirectory: project});
    if (pending.current?.signature !== signature) {
      const current = await refresh();
      pending.current = {signature, payload: {host, template, projectDirectory: project, expectedVersion: current.connection.version, requestId: crypto.randomUUID()}};
    }
    let result;
    try {result = await request('/api/agent-connection/check', pending.current.payload);}
    catch(e){if([409,410].includes(e.status))pending.current=null;throw e;}
    setCheck(result); pending.current = null; await refresh(); return result;
  }
  const verified = status?.connection.state === 'verified' && check?.connection.id === status.connection.id;
  const replaced = check && status?.connection.id && check.connection.id !== status.connection.id;
  async function next() {
    await run(async () => {
      if (step === 0) {await refresh(); setStep(1);}
      else if (step === 1) {await generatePlan(); setStep(2);}
      else if (step === 2) {await createCheck(); setStep(3);}
      else if (step === 3 && verified) setStep(4);
    });
  }
  function trap(e) {
    if (e.key === 'Escape' && !busy) {e.stopPropagation(); onClose(); return;}
    if (e.key !== 'Tab') return;
    const nodes = [...dialog.current.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]')].filter(n => n.getClientRects().length);
    const first = nodes[0], last = nodes[nodes.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === heading.current)) {e.preventDefault(); last?.focus();}
    else if (!e.shiftKey && document.activeElement === last) {e.preventDefault(); first?.focus();}
  }
  const titles = ['Meet your job-search partner.', 'Make sure the essentials are ready.', 'Give your agent the right workflow.', 'Let your agent check in.', 'You’re ready for the next step.'];
  const subtitles = ['Choose where your agent runs and which workflow it should use.', 'Missing optional details can be added later. A resume is needed before real applications.', 'These settings use this workspace’s actual paths and port. Review and apply them in your agent host.', 'Copy the prompt into your agent. Career Hub will show a receipt only after the local adapter reads this workspace.', 'Start with a plan or shortlist. You decide when to authorize applications and mailbox work.'];
  const workflowPrefix = template === 'public' ? 'Use career-hub-agent (or read the bundled workflow with get_agent_workflow). ' : 'Use my existing job-search workflow. ';
  const tasks = [
    {title: 'Make a search plan', detail: 'Turn your profile and preferences into a practical plan.', text: workflowPrefix + 'Read my current Career Hub profile, search preferences, workspace settings and registered resumes using get_agent_context. Propose a job-search plan and list missing facts. Do not submit applications, change records or access my mailbox.'},
    {title: 'Shortlist matching roles', detail: 'Research first, then review the fit together.', text: workflowPrefix + 'Read my current Career Hub context and existing application records. With an available authorized browser/search tool, shortlist five matching roles from my saved preferences. Deduplicate before recommending them, verify official job links, and explain the fit and missing requirements. Do not fill forms, submit applications or change records.'},
    {title: 'Review recruiting follow-ups', detail: 'Use your own authorized mailbox connection.', text: workflowPrefix + 'First check whether you have my authorized mailbox connection. If available, read recruiting follow-ups within the last 14 days, including spam, and compare them with Career Hub. Report interview invitations, assessments, requests for information and uniquely matched status changes. Do not send, draft, delete, label or modify messages, or change tracker records yet. If the mailbox is not connected, tell me instead of claiming to have checked it.'}
  ];
  return <div className="agent-wizard-backdrop"><section className="agent-wizard" role="dialog" aria-modal="true" aria-labelledby="agent-wizard-heading" ref={dialog} onKeyDown={trap}>
    <header className="agent-wizard-top"><div><span className="agent-mark" aria-hidden="true">↗</span><strong>Connect your agent</strong><span className="soft-label">Optional setup</span></div><button className="icon-button" aria-label="Close agent setup" onClick={onClose} disabled={busy}>×</button></header>
    <div className="agent-wizard-layout"><nav className="agent-step-nav" aria-label="Agent setup progress"><ol>{steps.map((label, i) => <li key={label} className={i === step ? 'current' : i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}><span>{i < step ? '✓' : i + 1}</span><strong>{label}</strong></li>)}</ol><p>Your model, accounts and external tools stay with your agent host.</p></nav>
      <div className="agent-wizard-body"><div className="agent-wizard-heading"><span className="eyebrow">STEP {step + 1} OF 5</span><h2 tabIndex={-1} ref={heading} id="agent-wizard-heading">{titles[step]}</h2><p>{subtitles[step]}</p></div>
      {error && <p className="alert error" role="alert">{error}</p>}
      {!status && !error && <p role="status" className="quiet">Loading your workspace…</p>}
      {step === 0 && <>
        <fieldset className="agent-hosts"><legend>Where will your agent run?</legend>{[['codex', 'Local Codex', 'Use Codex on this computer with the public job-search template.'], ['mcp', 'Another local MCP host', 'Use the stdio adapter and the workflow tools in your own host.'], ['cloud', 'Cloud-only agent', 'View the local-access limitation and a handoff prompt.']].map(([value, title, detail]) => <label key={value} className={host === value ? 'agent-host selected' : 'agent-host'}><input type="radio" name="agent-host" value={value} checked={host === value} disabled={busy} onChange={() => {setHost(value); setPlan(null); setCheck(null); setConfigTab('fields');}}/><div><strong>{title}</strong><p>{detail}</p></div></label>)}</fieldset>
        {host === 'cloud' ? <><div className="agent-note"><strong>This setup needs an agent on this computer.</strong><p>A cloud-only chat cannot reach this local service without a separately configured local executor or bridge. Career Hub does not include that bridge. Use a local agent to read and update your workspace.</p></div><CopyBlock label="Cloud-to-local handoff prompt" text={handoff}/></> : <fieldset className="agent-template-choice"><legend>Your job-search workflow</legend><label className="check-field"><input type="radio" name="agent-template" checked={template === 'public'} onChange={() => {setTemplate('public'); setPlan(null);}}/><span><strong>Use Career Hub’s public agent template</strong><small>Recommended · screening, deduplication, confirmed submissions and follow-up evidence.</small></span></label><label className="check-field"><input type="radio" name="agent-template" checked={template === 'own'} onChange={() => {setTemplate('own'); setPlan(null);}}/><span><strong>Use my own workflow</strong><small>Connect the same tools and keep your existing agent instructions.</small></span></label><p className="quiet">The public template contains reusable instructions and blank examples. You use your own model account, profile, resumes and logins.</p></fieldset>}
      </>}
      {step === 1 && status && <><div className="agent-readiness">{status.readiness.map(item => <div key={item.id}><span className={'agent-check-icon ' + item.state} aria-hidden="true">{item.state === 'ready' ? '✓' : item.state === 'blocked' ? '!' : '○'}</span><div><strong>{item.label}</strong><p>{item.detail}</p></div><span className="soft-label">{item.state === 'ready' ? 'Ready' : item.state === 'blocked' ? 'Needs attention' : 'Optional'}</span>{item.id === 'profile' && item.state === 'optional' && <button className="text-button" disabled={busy} onClick={() => run(onProfile)}>Add details</button>}{item.id === 'resumes' && item.state === 'optional' && <button className="text-button" onClick={onResumes}>Add resume</button>}</div>)}</div><button className="secondary compact" disabled={busy} onClick={() => run(refresh)}>Check again</button><div className="agent-note"><strong>Your local app is ready. The agent is verified in step 4.</strong><p>These checks do not test your browser, mailbox, model account or skill installation.</p></div></>}
      {step === 2 && plan && <>
        {template === 'public' && <section className="agent-template-install"><div className="agent-section-title"><h3>1. Add the public template</h3><a className="text-button" href="/api/agent-template">Download template ZIP ↓</a></div>{host === 'codex' ? <><label className="field">Codex project folder<input value={project} onChange={e => setProject(e.target.value)} spellCheck={false}/></label>{project !== plan.projectDirectory && <button className="secondary compact" disabled={busy} onClick={() => run(generatePlan)}>Update install command</button>}<CopyBlock label="Install the template in this project" text={plan.installCommand} note="Run this command in your terminal. It adds only the public template under .agents/skills. An existing different or customized template is preserved."/><a className="text-button" href={plan.docs.codexSkills} target="_blank" rel="noreferrer">Codex skill documentation ↗</a></> : <p className="quiet">Install the downloaded folder using your host’s supported skill flow, or let your agent read the same bundled instructions through get_agent_workflow. Host-specific compatibility is not assumed.</p>}<p className="quiet">Only the public template files and their license are included. Your private profile, resumes and configuration are never bundled.</p></section>}
        <section className="agent-host-config"><h3>{template === 'public' ? '2.' : '1.'} Add Career Hub’s tools</h3><p className="quiet">Choose stdio / local process in your host’s MCP settings. No model API key is needed for this local connection.</p><div className="agent-config-tabs" role="tablist" aria-label="Connection configuration format">{[['fields', 'Settings fields'], ['json', 'MCP JSON'], ...(host === 'codex' ? [['toml', 'Codex TOML']] : [])].map(([id, title]) => <button role="tab" aria-selected={configTab === id} key={id} onClick={() => setConfigTab(id)}>{title}</button>)}</div>{configTab === 'fields' ? <><dl className="agent-config-fields">{[['Server name', plan.serverName], ['Transport', 'stdio'], ['Command', plan.config.command], ['Arguments', JSON.stringify(plan.config.args)], ['CAREER_HUB_DATA_DIR', plan.config.env.CAREER_HUB_DATA_DIR], ['PORT', plan.config.env.PORT]].map(([key, value]) => <div key={key}><dt>{key}</dt><dd><code>{value}</code></dd></div>)}</dl>{host === 'codex' && <CopyBlock label="Optional Codex CLI command" text={plan.codexCommand} note="If you have the Codex CLI, this registers the named MCP entry in your Codex configuration. Otherwise use the fields above in your host’s MCP settings. Restart or reload the host after adding the server."/>}</> : <CopyBlock label={configTab === 'json' ? 'MCP server configuration' : 'Codex configuration snippet'} text={configTab === 'json' ? plan.json : plan.toml} note="Merge this named entry using your host’s supported configuration flow. Keep unrelated existing servers and settings."/>}{host === 'codex' && <a className="text-button" href={plan.docs.codexMcp} target="_blank" rel="noreferrer">Codex MCP documentation ↗</a>}</section><div className="agent-note"><strong>Apply the configuration in your host, then continue.</strong><p>This webpage displays setup instructions. It does not install software, alter global host settings or claim your agent is connected.</p></div>
      </>}
      {step === 3 && check && <>
        <div className={'agent-verification ' + (verified ? 'verified' : '')} role="status"><span aria-hidden="true">{verified ? '✓' : '↻'}</span><div><strong>{verified ? 'Your agent read this workspace.' : replaced ? 'A newer check replaced this prompt.' : stateLabel[status?.connection.state] || 'Waiting for agent check'}</strong><p>{verified ? `Readback recorded ${time(status.connection.verifiedAt,status.settings.timeZone)} via ${status.connection.transport}.` : `This prompt expires ${time(check.connection.expiresAt,status?.settings.timeZone)}. Paste it into the agent you configured.`}</p></div></div>
        <CopyBlock label="Read-only verification prompt for your agent" text={check.prompt}/>
        {pollError && <p className="alert error" role="alert">Could not refresh the receipt: {pollError}</p>}
        <div className="agent-check-actions"><button className="secondary" disabled={busy} onClick={() => run(refresh)}>Refresh verification</button><button className="text-button" disabled={busy} onClick={() => run(createCheck)}>Create a fresh check</button></div>
        <p className="quiet">Generating or copying this prompt does not verify a connection. The adapter records a receipt after reading this workspace. This does not prove continuous agent presence or independent host identity.</p>
        {verified && <CapabilityTable capabilities={status.connection.capabilities}/>}
      </>}
      {step === 4 && status && (verified ? <><div className="agent-verification verified"><span aria-hidden="true">✓</span><div><strong>Workspace readback verified</strong><p>{time(status.connection.verifiedAt,status.settings.timeZone)} · {status.settings.workspaceName}</p></div></div><CapabilityTable capabilities={status.connection.capabilities}/><h3 className="agent-task-heading">Choose a first task to copy</h3>{tasks.map(task => <details className="agent-task" key={task.title}><summary><strong>{task.title}</strong><small>{task.detail}</small></summary><CopyBlock label={task.title + ' prompt'} text={task.text}/></details>)}<div className="agent-note"><strong>Your authorization comes with your task.</strong><p>Connection setup does not start applications, mailbox review, assessments or messages. Read and send a task in your agent host when you are ready.</p></div></> : <div className="agent-note" role="status"><strong>The connection check changed.</strong><p>A newer check or configuration change replaced this receipt. Go back to verification and create a fresh check.</p><button className="secondary" onClick={()=>setStep(3)}>Return to verification</button></div>)}
      <footer className="agent-wizard-footer"><button className="text-button" disabled={busy || step === 0} onClick={() => {setStep(s => s - 1); setError('');}}>← Back</button>{step === 4 ? <button className="primary" onClick={onClose}>Back to Career Hub</button> : <button className="primary" disabled={busy || !status || host === 'cloud' || step === 1 && status.readiness.some(item => item.state === 'blocked') || step === 2 && (!plan || project !== plan.projectDirectory) || step === 3 && !verified} onClick={next}>{busy ? 'Preparing…' : step === 2 ? 'I’ve added the configuration →' : step === 3 ? 'See first tasks →' : 'Continue →'}</button>}</footer>
      </div>
    </div>
  </section></div>;
}
