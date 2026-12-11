import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import os from 'node:os';
import {JsonStore} from '../local/json-store.mjs';
import {configureRecruitingSync,recruitingSyncStatus} from '../local/recruiting-sync.mjs';
import {scanQuery} from '../shared/recruiting-sync.mjs';
import {APP_ROOT,physicalPath} from '../local/runtime-paths.mjs';

test('real CLI/MCP retain offline batches and the server verifies them at startup without an open chat', {timeout:20000},async t=>{
  const reservation=http.createServer();let port;
  try{reservation.listen(0,'127.0.0.1');await once(reservation,'listening');port=reservation.address().port;await new Promise(r=>reservation.close(r));}
  catch(e){reservation.close();if(['EACCES','EPERM'].includes(e.code)&&process.env.CAREER_HUB_REQUIRE_LOOPBACK!=='1'){t.skip('Loopback listeners are unavailable.');return;}throw e;}
  const root=physicalPath(await mkdtemp(path.join(os.tmpdir(),'career-mail-http-'))),store=new JsonStore(root),campaign='Demo campaign',baseline='2026-12-01T00:00:00Z';
  const env={...process.env,CAREER_HUB_DATA_DIR:root,PORT:String(port)};delete env.CAREER_DESK_ROOT;
  let server; t.after(async()=>{if(server&&server.exitCode===null&&server.signalCode===null){const exited=once(server,'exit');server.kill('SIGTERM');await Promise.race([exited,delay(3000,undefined,{ref:false})]);if(server.exitCode===null&&server.signalCode===null){server.kill('SIGKILL');await exited;}}await rm(root,{recursive:true,force:true});});
  await store.initialize({snapshot:{applications:[{id:'demo-app',label:'Example Systems — Engineer',company:'Example Systems',role:'Engineer',sheet:campaign,rawStatus:'submitted'}],source:{name:'Synthetic integration fixture'}}});
  await configureRecruitingSync(store,{requestId:'demo-config-http',campaign,baseline,expectedVersion:0});
  const scan=(requestId,scanFrom,scanThrough)=>({requestId,campaign,scanFrom,scanThrough,allPagesComplete:true,scannedMessages:4,query:scanQuery(scanFrom,scanThrough),events:[]});
  const first=scan('demo-cli-offline',baseline,'2026-12-02T00:00:00Z'),second=scan('demo-mcp-offline','2026-12-02T00:00:00Z','2026-12-03T00:00:00Z');
  await mkdir(path.join(root,'work'));await writeFile(path.join(root,'work','scan.json'),JSON.stringify(first));
  async function run(script,args=[],input){const child=spawn(process.execPath,[path.join(APP_ROOT,script),...args],{cwd:os.tmpdir(),env,stdio:['pipe','pipe','pipe']});let output='',error='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>error+=b);child.stdin.end(input);const [code]=await once(child,'exit');return {code,output,error};}
  const queued=await run('scripts/agent-local.mjs',['mail-submit','--input','work/scan.json']);assert.equal(queued.code,2,queued.error);assert.equal(JSON.parse(queued.output).state,'pending');
  const rpc={jsonrpc:'2.0',id:7,method:'tools/call',params:{name:'submit_recruiting_scan',arguments:second}};
  const mcp=await run('scripts/mcp-local.mjs',[],JSON.stringify(rpc)+'\n');const result=JSON.parse(mcp.output).result;assert.equal(result.isError,true);assert.equal(JSON.parse(result.content[0].text).state,'pending');
  assert.equal((await recruitingSyncStatus(store,{campaign})).checkedThrough,undefined);
  server=spawn(process.execPath,[path.join(APP_ROOT,'app/local-server.mjs')],{cwd:os.tmpdir(),env,stdio:['ignore','pipe','pipe']});let logs='';server.stdout.on('data',b=>logs+=b);server.stderr.on('data',b=>logs+=b);
  for(let n=0;n<200;n++){if(server.exitCode!==null)assert.fail(logs);if((await recruitingSyncStatus(store,{requestId:second.requestId})).state==='verified')break;await delay(25);}
  const receipt=await recruitingSyncStatus(new JsonStore(root),{requestId:second.requestId});assert.equal(receipt.state,'verified',logs);assert.equal(receipt.confirmedSaved,true);assert.equal(receipt.result.checkedThrough,'2026-12-03T00:00:00.000Z');
  const cliStatus=await run('scripts/agent-local.mjs',['mail-status','--request-id',first.requestId]);assert.equal(cliStatus.code,0);assert.equal(JSON.parse(cliStatus.output).confirmedSaved,true);
  const third=scan('demo-mcp-live','2026-12-03T00:00:00Z','2026-12-04T00:00:00Z');
  const live=await run('scripts/mcp-local.mjs',[],JSON.stringify({...rpc,params:{...rpc.params,arguments:third}})+'\n');const liveReceipt=JSON.parse(JSON.parse(live.output).result.content[0].text);assert.equal(liveReceipt.state,'verified');
  const origin='http://127.0.0.1:'+port;
  const state=await (await fetch(origin+'/api/state')).json();assert.equal(state.connections.mailboxSync.scopes[0].checkedThrough,'2026-12-04T00:00:00.000Z');assert.equal(state.connections.mailboxSync.scheduleVerified,false);
  const manifest=await (await fetch(origin+'/api/revision')).json();assert.match(manifest.token,/:mailbox:/);
  assert.equal((await fetch(origin+'/api/recruiting/submit',{method:'POST',headers:{origin:'https://evil.example.test','content-type':'application/json'},body:JSON.stringify(third)})).status,403);
});
