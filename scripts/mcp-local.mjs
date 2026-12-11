import {JsonStore} from '../local/json-store.mjs';
import {enqueueRecruitingScan,recruitingSyncStatus} from '../local/recruiting-sync.mjs';
import readline from 'node:readline';
import {isAgentSubmission,enqueueSubmission} from '../local/submission-outbox.mjs';
import {resolveRuntimePaths, runtimeOrigin, runtimeRequest} from '../local/runtime-paths.mjs';
const lines=readline.createInterface({input:process.stdin,crlfDelay:Infinity});
for await(const line of lines){if(!line.trim())continue;let p,queued,mailQueued,mailStore;try{p=JSON.parse(line);const paths=resolveRuntimePaths(),root=paths.dataRoot,origin=runtimeOrigin();
 if(p.method==='tools/call'&&p.params?.name==='submit_recruiting_scan'){mailStore=new JsonStore(root);mailQueued=await enqueueRecruitingScan(mailStore,p.params.arguments);p={...p,params:{name:'retry_recruiting_scan',arguments:{requestId:mailQueued.requestId}}};}
 if(p.method==='tools/call'&&p.params?.name==='save_application'&&isAgentSubmission(p.params?.arguments))queued=await enqueueSubmission(root,p.params.arguments);
 const r=await runtimeRequest(paths,origin,(queued?'/api/submission-outbox/flush':'/mcp'),{method:'POST',signal:AbortSignal.timeout(20000),headers:{origin,'content-type':'application/json','x-career-hub-agent-transport':'stdio'},body:queued?JSON.stringify({requestId:queued.requestId}):JSON.stringify(p)});if(r.status===202)continue;const body=await r.json();
 process.stdout.write(JSON.stringify(queued?{jsonrpc:'2.0',id:p.id,result:{isError:!r.ok,content:[{type:'text',text:JSON.stringify(body)}]}}:body)+'\n');
}catch(e){if(mailQueued&&p?.id!==undefined){const receipt=await recruitingSyncStatus(mailStore,{requestId:mailQueued.requestId});process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:p.id,result:{isError:receipt.state!=='verified',content:[{type:'text',text:JSON.stringify({...receipt,reason:receipt.reason||'Retained locally; server readback is not verified.'})}]}})+'\n');continue;}if(p?.id!==undefined)process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:p.id,error:{code:-32000,message:queued?'Confirmed submission is queued for the Career Hub service; not yet verified. requestId='+queued.requestId+'. '+e.message:'Start the local Career Hub server first. '+e.message}})+'\n');}}
