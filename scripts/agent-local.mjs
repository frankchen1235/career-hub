import {JsonStore} from '../local/json-store.mjs';
import {enqueueRecruitingScan,recruitingSyncStatus} from '../local/recruiting-sync.mjs';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import path from 'node:path';
import {resolveRuntimePaths, runtimeOrigin, runtimeRequest, agentFilePath} from '../local/runtime-paths.mjs';
import {isAgentSubmission, enqueueSubmission, submissionStatus} from '../local/submission-outbox.mjs';

const [command, ...args] = process.argv.slice(2);
const get = k => {const i = args.indexOf(k); return i < 0 ? null : args[i + 1];};
const routes = {save: '/api/applications/save', progress: '/api/progress', assignment: '/api/assignments/create', 'assignment-update': '/api/assignments/update', prepare: '/api/preparation/create', 'import-preview': '/api/import/preview', 'import-commit': '/api/import/commit', classification: '/api/classification', context: '/api/context', event: '/api/event', resume: '/api/resumes/add', 'resume-directions': '/api/resumes/directions', 'resume-status': '/api/resumes/status', export: '/api/export', 'settings-save': '/api/settings'};

try {
  const paths = resolveRuntimePaths();
  const root = paths.dataRoot, origin = runtimeOrigin();
  if(['mail-status','mail-submit','mail-retry','mail-configure'].includes(command)){
    const store=new JsonStore(root);
    if(command==='mail-status')console.log(JSON.stringify(await recruitingSyncStatus(store,{requestId:get('--request-id')||undefined,campaign:get('--campaign')||undefined}),null,2));
    else{
      let payload,endpoint;
      if(command==='mail-retry'){if(!get('--request-id'))throw Error('--request-id is required.');payload={requestId:get('--request-id')};endpoint='/api/recruiting/retry';}
      else{
        if(!get('--input'))throw Error('--input is required.');
        payload=JSON.parse(await readFile(agentFilePath(paths,get('--input')),'utf8'));
        if(command==='mail-submit'){await enqueueRecruitingScan(store,payload);payload={requestId:payload.requestId};endpoint='/api/recruiting/retry';}
        else endpoint='/api/recruiting/configure';
      }
      try{
        const response=await runtimeRequest(paths,origin,endpoint,{method:'POST',headers:{origin,'content-type':'application/json','x-career-hub-agent-transport':'cli'},body:JSON.stringify(payload)}),result=await response.json();
        if(!response.ok)throw Error(result.error||'Mailbox operation failed.');
        console.log(JSON.stringify(result,null,2));if(result.state&&result.state!=='verified')process.exitCode=result.state==='pending'?2:1;
      }catch(e){
        if(command==='mail-submit'||command==='mail-retry'){const receipt=await recruitingSyncStatus(store,{requestId:payload.requestId});console.log(JSON.stringify({...receipt,reason:receipt.reason||e.message}));process.exitCode=receipt.state==='pending'?2:1;}
        else throw e;
      }
    }
  } else if (command === 'sync-status') {
    console.log(JSON.stringify(await submissionStatus(root, get('--request-id')), null, 2));
  } else {
    if (!['workspace', 'health', 'settings', 'connection', 'agent-context', 'agent-verify', ...Object.keys(routes)].includes(command)) throw Error('Commands: workspace [--output file], health, settings, connection, agent-context, agent-verify --code CODE, sync-status [--request-id id], ' + Object.keys(routes).join(', ') + ' --input request.json');
    const input = get('--input');
    if (routes[command] && !input) throw Error('--input is required; use a stable requestId and current version.');
    if(command==='agent-verify'&&!/^[a-f0-9]{48}$/.test(get('--code')||''))throw Error('Use agent-verify --code with the current guide verification code.');
    const raw = command==='agent-verify'?JSON.stringify({verificationCode:get('--code')}):input ? await readFile(agentFilePath(paths, input), 'utf8') : undefined;
    const payload = raw ? JSON.parse(raw) : null;
    let queued;
    if (command === 'save' && isAgentSubmission(payload)) queued = await enqueueSubmission(root, payload);
    const endpoint = queued ? '/api/submission-outbox/flush' : command === 'workspace' ? '/api/state' : command === 'health' ? '/api/health' : command === 'settings' ? '/api/settings' : command==='connection'?'/api/agent-connection':command==='agent-context'?'/api/agent-context':command==='agent-verify'?'/api/agent-verify':routes[command];
    let response;
    try {
      response = await runtimeRequest(paths, origin, endpoint, {
        headers: {Origin: origin, 'content-type': 'application/json','x-career-hub-agent-transport':'cli'}, method: routes[command]||command==='agent-verify' ? 'POST' : 'GET',
        body: queued ? JSON.stringify({requestId: queued.requestId}) : raw});
    } catch (e) {
      if (queued) {
        console.log(JSON.stringify({requestId: queued.requestId, queued: true, confirmedSaved: false,
          reason: 'Submission request retained; synchronization is not verified. ' + e.message, userDataDirectory: root,
          statusCommand: 'node scripts/agent-local.mjs sync-status --request-id ' + queued.requestId}));
        process.exitCode = 2;
      } else throw e;
    }
    if (response) {
      const result = await response.json();
      if (!response.ok && queued) {
        const status = await submissionStatus(root, queued.requestId);
        console.log(JSON.stringify({requestId: queued.requestId, queued: true, confirmedSaved: false,
          state: status?.state || 'pending', reason: result.error || 'Service has not verified this submission yet.'}));
        process.exitCode = status?.state === 'needs_review' ? 1 : 2;
      } else if (!response.ok) throw Error(result.error || 'Local request failed.');
      else {
        const output = get('--output');
        if (output) {
          const file = agentFilePath(paths, output, {output: true});
          await mkdir(path.dirname(file), {recursive: true, mode: 0o700});
          await writeFile(file, JSON.stringify(result, null, 2), {mode: 0o600});
          console.log(JSON.stringify({output: file, revision: result.snapshot?._version, applications: result.snapshot?.applications.length, storage: result.connections?.storage}));
        } else console.log(JSON.stringify(result, null, 2));
      }
    }
  }
} catch (e) {console.error(e.message); process.exitCode = 1;}
