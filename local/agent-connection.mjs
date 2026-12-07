import path from 'node:path';
import {JOB_CATEGORY_LABELS, resumeDirections, isActiveResume, RESUME_MATCHING_GUIDANCE} from '../shared/job-categories.mjs';
import {readFile, access} from 'node:fs/promises';
import {randomBytes, randomUUID, timingSafeEqual} from 'node:crypto';
import {APP_ROOT, physicalPath} from './runtime-paths.mjs';
import {digest, problem} from './json-store.mjs';
import {candidateSettings} from './candidate-settings.mjs';
import {templateFiles, workflowSection, TEMPLATE_NAME} from './agent-template.mjs';
import {workspaceSettings} from '../shared/workspace-settings.mjs';

const HOSTS = ['codex', 'mcp'];
const CHECK_LIFETIME = 10 * 60 * 1000;
const unknownCapabilities = () => Object.fromEntries(['browser', 'uploads', 'mailbox'].map(k => [k, {state: 'unknown', tool: '', note: ''}]));
export function connectionRuntime(store, value = {}) {
  const origin = value.origin || 'http://127.0.0.1:5174', url = new URL(origin);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.pathname !== '/' || url.search || url.hash || url.username || url.password) throw problem('Agent setup requires the current loopback service address.');
  return {appRoot: physicalPath(value.appRoot || APP_ROOT), dataRoot: store.root, origin: url.origin, nodePath: value.nodePath || process.execPath, platform: value.platform || process.platform};
}
const identity = (runtime, templateDigest) => digest({...runtime, templateDigest});
const quote = (value, platform) => platform === 'win32' ? "'" + value.replaceAll("'", "''") + "'" : "'" + value.replaceAll("'", "'\\''") + "'";
function command(executable, args, platform) {return (platform === 'win32' ? '& ' : '') + [executable, ...args].map(v => quote(String(v), platform)).join(' ');}
function exposed(connection, binding, now) {
  if (!connection) return {state: 'not_configured', version: 0, capabilities: unknownCapabilities()};
  let state = connection.verifiedAt ? 'verified' : Date.parse(connection.expiresAt) > now ? 'waiting' : 'expired';
  if (connection.binding !== binding) state = 'stale';
  const {codeHash, binding: _, ...safe} = connection;
  return {...safe, state, version: connection.version, capabilities: state === 'verified' ? connection.capabilities : unknownCapabilities(), verificationMeaning: 'A local adapter read this workspace at the shown time. This is not continuous presence or independent proof of a model, template installation, browser or mailbox.'};
}
export async function agentConnectionStatus(store, options = {}) {
  const runtime = connectionRuntime(store, options);
  let template;
  try{template=await templateFiles(runtime.appRoot);}catch{template={name:TEMPLATE_NAME,root:path.join(runtime.appRoot,'skills',TEMPLATE_NAME),digest:null,entries:[]};}
  const [s, candidate] = await Promise.all([store.read(), candidateSettings(store)]);
  let adapterReady = true; try {await access(path.join(runtime.appRoot, 'scripts/mcp-local.mjs'));} catch {adapterReady = false;}
  const profile = candidate.profile.candidate || {}, prefs = candidate.preferences.search || {};
  return {runtime, template: {name: template.name, directory: template.root, digest: template.digest, fileCount: template.entries.length, downloadUrl: '/api/agent-template'},
    readiness: [
      {id: 'service', label: 'Career Hub service', state: 'ready', detail: 'This local service answered the setup request.'},
      {id: 'workspace', label: 'Your data folder', state: 'ready', detail: store.root},
      {id: 'profile', label: 'Personal profile', state: profile.fullName && profile.email ? 'ready' : 'optional', detail: profile.fullName && profile.email ? 'Name and email are saved. Other facts may still be unspecified.' : 'Add your details in Settings when you are ready.'},
      {id: 'resumes', label: 'Resume versions', state: s.resumes.resumes.filter(isActiveResume).length ? 'ready' : 'optional', detail: s.resumes.resumes.filter(isActiveResume).length ? `${s.resumes.resumes.filter(isActiveResume).length} registered PDF version(s).` : 'Add a resume before asking an agent to submit applications.'},
      {id: 'preferences', label: 'Search preferences', state: prefs.roleCategories?.length || prefs.jobTitles?.length || prefs.locations?.length ? 'ready' : 'optional', detail: 'Your saved preferences will be provided to the connected agent.'},
      {id: 'adapter', label: 'Local MCP adapter', state: adapterReady && Number(process.versions.node.split('.')[0]) >= 24 ? 'ready' : 'blocked', detail: adapterReady ? 'Uses this app’s Node executable and selected data folder.' : 'The adapter file is missing from this program copy.'},
      {id: 'template', label: 'Public agent template', state: template.digest?'ready':'blocked', detail: template.digest?'The bundled workflow is available. Host installation has not been inferred.':'The public bundle is incomplete or linked. Restore the template and license from the program source before connecting.'}],
    connection: exposed(s.applications.agentConnection, identity(runtime, template.digest), options.now ?? Date.now()),
    settings: workspaceSettings(s.applications)};
}
export async function connectionPlan(store, p = {}, options = {}) {
  if (!HOSTS.includes(p.host)) throw problem('Choose local Codex or another local MCP host. Cloud-only sessions need a local handoff.');
  if (!['public', 'own'].includes(p.template)) throw problem('Choose the public template or your own workflow.');
  const status = await agentConnectionStatus(store, options), r = status.runtime;
  if(status.readiness.some(item=>item.state==='blocked'))throw problem('The adapter or public template is not ready. Restore the missing program files and check again.',409);
  const project = p.projectDirectory || r.appRoot;
  if (typeof project !== 'string' || !path.isAbsolute(project) || /[\u0000\r\n]/.test(project)) throw problem('Choose an absolute project folder path.');
  const serverName = 'career_hub_' + digest({dataRoot: r.dataRoot, appRoot: r.appRoot, origin: r.origin}).slice(0, 10);
  const config = {command: r.nodePath, args: [path.join(r.appRoot, 'scripts/mcp-local.mjs')], env: {CAREER_HUB_DATA_DIR: r.dataRoot, PORT: new URL(r.origin).port}};
  const codexCommand = command('codex', ['mcp', 'add', serverName, '--env', 'CAREER_HUB_DATA_DIR=' + r.dataRoot, '--env', 'PORT=' + config.env.PORT, '--', config.command, ...config.args], r.platform);
  const toml = [`[mcp_servers.${serverName}]`, 'command = ' + JSON.stringify(config.command), 'args = ' + JSON.stringify(config.args), '', `[mcp_servers.${serverName}.env]`, ...Object.entries(config.env).map(([k, v]) => k + ' = ' + JSON.stringify(v))].join('\n');
  return {host: p.host, template: p.template, serverName, config, json: JSON.stringify({mcpServers: {[serverName]: config}}, null, 2), toml, codexCommand,
    installCommand: p.template === 'public' ? command(r.nodePath, [path.join(r.appRoot, 'scripts/install-agent-template.mjs'), '--project', project], r.platform) : null,
    projectDirectory: project, templateDirectory: status.template.directory, templateDigest: status.template.digest,
    docs: {codexMcp: 'https://developers.openai.com/codex/mcp', codexSkills: 'https://developers.openai.com/codex/skills'},
    notice: 'Commands are displayed for you to review and run. The webpage does not edit host configuration, install a skill or connect external accounts.'};
}
function validateProof(connection, code, binding, now, {allowVerified = false} = {}) {
  if (!connection || connection.binding !== binding) throw problem('This connection check belongs to another program, data folder or template. Start a new check.', 409);
  if (typeof code !== 'string' || !/^[a-f0-9]{48}$/.test(code)) throw problem('Use the verification code from the current connection guide.');
  const expected = Buffer.from(connection.codeHash, 'hex'), actual = Buffer.from(digest(code), 'hex');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw problem('This verification code does not match the current check.', 409);
  if (Date.parse(connection.expiresAt) <= now && !(allowVerified && connection.verifiedAt)) throw problem('This connection check expired. Create a new check in Career Hub.', 410);
}
export async function beginAgentCheck(store, p, options = {}) {
  const plan = await connectionPlan(store, p, options), runtime = connectionRuntime(store, options), now = options.now ?? Date.now();
  const result = await store.mutate({...p, operation: 'agent_connection_check'}, async s => {
    const previous = s.applications.agentConnection;
    if (p.expectedVersion !== (previous?.version || 0)) throw problem('Connection setup changed in another tab. Refresh before creating a new check.', 409);
    const code = randomBytes(24).toString('hex'), id = randomUUID();
    const connection = {id, host: p.host, template: p.template, version: (previous?.version || 0) + 1, binding: identity(runtime, plan.templateDigest), codeHash: digest(code), createdAt: new Date(now).toISOString(), expiresAt: new Date(now + CHECK_LIFETIME).toISOString(), verifiedAt: null, capabilities: unknownCapabilities()};
    s.applications.agentConnection = connection; s.applications._version++;
    store.event(s, 'agent_connection_check_started', null, {connectionId: id, host: p.host});
    const workflow = p.template === 'public' ? `Use the public ${TEMPLATE_NAME} workflow. Read get_agent_workflow(section="overview") and its relevant references; if the installed skill is not discoverable, read the bundled workflow through that tool.` : 'Use my own job-search workflow, while following Career Hub’s validated tracking rules.';
    const prompt = `${workflow}\nConnect to the local MCP server ${plan.serverName}. Perform a read-only workspace check by calling get_agent_context with verificationCode ${JSON.stringify(code)}. Confirm the returned workspace, campaign, timezone, profile gaps and registered resume IDs. This check only updates connection metadata; do not create or edit applications, send mail, apply to jobs or change host settings.\nAfter the check, inspect your actual tool inventory. Use report_agent_capabilities with the returned connectionId and connectionVersion, this same verificationCode, and a stable requestId. Report browser, uploads and mailbox separately as available, unavailable or unknown, naming only tool names and a short explanation. Do not open accounts, read mail, upload a file or test an external action as part of this check. Capability reports are self-reported, not independently verified. If Career Hub tools are absent, report that instead of claiming a connection.`;
    return {connection: exposed(connection, connection.binding, now), verificationCode: code, prompt};
  });
  const latest=(await store.read()).applications.agentConnection;
  if(latest?.id!==result.connection.id||latest.binding!==identity(runtime,plan.templateDigest))throw problem('A newer connection check or configuration change replaced this request. Refresh the guide before continuing.',409);
  return result;
}
export async function getAgentContext(store, p = {}, options = {}) {
  const runtime = connectionRuntime(store, options), template = await templateFiles(runtime.appRoot);
  const [s, candidate] = await Promise.all([store.read(), candidateSettings(store)]);
  let answers;
  try {answers = JSON.parse(await readFile(await store.safePath('agent/confirmed-answers.json'), 'utf8'));} catch (e) {if (e.code !== 'ENOENT') throw problem('The confirmed answers file could not be read. It has not been changed.', 409); answers = {schemaVersion: 1, answers: []};}
  const settings = workspaceSettings(s.applications);
  const result = {workspace: {appDirectory: runtime.appRoot, userDataDirectory: store.root, origin: runtime.origin}, settings, profile: candidate.profile, preferences: candidate.preferences, confirmedAnswers: answers, profileVersion: candidate.version,
    jobCategories: JOB_CATEGORY_LABELS, resumeMatchingGuidance: RESUME_MATCHING_GUIDANCE, resumes: s.resumes.resumes.filter(isActiveResume).map(r => ({...r, directions: resumeDirections(r), directionSource: r.directionSource || 'legacy', metadataVersion: r.metadataVersion ?? 0})), retiredResumes: s.resumes.resumes.filter(r => !isActiveResume(r)), applicationCount: s.applications.applications.length,
    workflow: {name: template.name, digest: template.digest, selected: s.applications.agentConnection?.template || 'public', sections: ['overview', 'applications', 'followups', 'tracking'], tool: 'get_agent_workflow', installationVerified: false},
    authorization: 'Profile and preferences do not authorize applications, messages, assessments, bookings or assignment submissions. Follow the user’s task and your host’s rules. Browser, upload and mailbox capabilities come from your host.'};
  if (p.verificationCode !== undefined) {
    if (!['stdio', 'cli'].includes(options.transport)) throw problem('Ask your local agent to run the check through the CLI or stdio adapter. A webpage health check cannot verify an agent connection.', 403);
    const now = options.now ?? Date.now(), binding = identity(runtime, template.digest);
    const verified = await store.mutate({requestId: 'agent-verify-' + digest(p.verificationCode).slice(0, 48), operation: 'agent_connection_verify', binding}, async current => {
      const connection = current.applications.agentConnection;
      validateProof(connection, p.verificationCode, binding, now);
      connection.verifiedAt = new Date(now).toISOString(); connection.transport = options.transport; connection.version++;
      connection.readback = {profileVersion: candidate.version, settingsVersion: settings._version, resumeIds: result.resumes.map(r => r.id)};
      current.applications._version++;
      store.event(current, 'agent_connection_verified', null, {connectionId: connection.id, transport: options.transport});
      return {connectionId: connection.id, connectionVersion: connection.version, verifiedAt: connection.verifiedAt};
    });
    // Idempotent receipts must not resurrect an invalidated or replaced check.
    const latest = (await store.read()).applications.agentConnection;
    validateProof(latest, p.verificationCode, binding, now, {allowVerified: true});
    if (latest.id !== verified.connectionId || !latest.verifiedAt) throw problem('A newer connection check replaced this one. Use the current guide.', 409);
    Object.assign(result, verified, {connectionVersion: latest.version});
  }
  return result;
}
export async function reportAgentCapabilities(store, p, options = {}) {
  if (!['stdio', 'cli'].includes(options.transport)) throw problem('Capability reports must come through a local agent adapter.', 403);
  if (!p.capabilities || Object.keys(p.capabilities).length !== 3 || ['browser', 'uploads', 'mailbox'].some(k => !Object.hasOwn(p.capabilities, k))) throw problem('Report browser, uploads and mailbox separately.');
  const reports = {};
  for (const key of ['browser', 'uploads', 'mailbox']) {
    const value = p.capabilities[key];
    if (!value || !['available', 'unavailable', 'unknown'].includes(value.state) || typeof value.tool !== 'string' || value.tool.length > 120 || typeof value.note !== 'string' || value.note.length > 400 || /[\u0000-\u001f\u007f]/.test(value.tool + value.note)) throw problem('Use a capability state, tool name and short note without credentials or message content.');
    if (value.state === 'available' && !value.tool.trim()) throw problem('Name the actual tool for a reported available capability.');
    reports[key] = {state: value.state, tool: value.tool.trim(), note: value.note.trim(), source: 'agent_reported', independentlyVerified: false};
  }
  const runtime = connectionRuntime(store, options), template = await templateFiles(runtime.appRoot), binding = identity(runtime, template.digest);
  const result = await store.mutate({...p, operation: 'agent_capabilities'}, async s => {
    const connection = s.applications.agentConnection;
    validateProof(connection, p.verificationCode, binding, options.now ?? Date.now(), {allowVerified: true});
    if (!connection.verifiedAt || connection.id !== p.connectionId || connection.version !== p.expectedVersion) throw problem('Complete the current connection check and use its latest version before reporting capabilities.', 409);
    connection.capabilities = reports; connection.capabilitiesReportedAt = new Date(options.now ?? Date.now()).toISOString(); connection.version++; s.applications._version++;
    store.event(s, 'agent_capabilities_reported', null, {connectionId: connection.id});
    return {connectionId: connection.id, connectionVersion: connection.version, capabilities: reports};
  });
  const current = (await store.read()).applications.agentConnection;
  validateProof(current, p.verificationCode, binding, options.now ?? Date.now(), {allowVerified: true});
  if (current.id !== result.connectionId) throw problem('A newer connection check replaced this report.', 409);
  return result;
}
