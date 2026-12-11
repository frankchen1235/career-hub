import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {APP_ROOT,physicalPath} from '../local/runtime-paths.mjs';
import {backgroundServiceCommands,backgroundServiceStatus} from '../local/background-service.mjs';
import {launchAgentDefinition} from '../scripts/service-macos.mjs';
import {localApi} from '../local/router.mjs';

async function fixture(t){
  const root=physicalPath(await mkdtemp(path.join(os.tmpdir(),'career-background-status-')));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dataRoot=path.join(root,'data'),home=path.join(root,'home');await mkdir(dataRoot);
  const runtime={appRoot:APP_ROOT,dataRoot,nodePath:process.execPath,platform:'darwin',origin:'http://127.0.0.1:5174',home,uid:42};
  return {root,dataRoot,home,runtime,store:{root:dataRoot}};
}
function inspector(f,{installed=false,loaded=false,definition,readError}={}){
  const commands=[];
  return {commands,
    readFile:async file=>{assert.equal(file,path.join(f.home,'Library/LaunchAgents/com.careerhub.public.plist'));if(readError)throw readError;if(!installed)throw Object.assign(Error('Missing'),{code:'ENOENT'});return '<plist/>';},
    run:(program,args)=>{commands.push([program,...args]);
      if(program==='/bin/launchctl')return {status:loaded?0:113};
      assert.equal(program,'/usr/bin/plutil');
      return {status:0,stdout:JSON.stringify(definition||launchAgentDefinition({root:APP_ROOT,dataRoot:f.dataRoot,nodePath:process.execPath,userHome:f.home}))};
    }
  };
}

test('background setup is explicit, readonly and distinguishes missing, registered and running services',async t=>{
  const f=await fixture(t);
  for(const [installed,loaded,runningInBackground,state] of [[false,false,false,'not_installed'],[true,false,false,'registered'],[true,true,false,'registered'],[true,true,true,'running']]){
    const dependencies=inspector(f,{installed,loaded});
    const status=await backgroundServiceStatus(f.store,{...f.runtime,runningInBackground},dependencies);
    assert.equal(status.state,state);assert.equal(status.runningInBackground,state==='running');
    assert.match(status.commands.install,/service-macos\.mjs/);
    assert.ok(dependencies.commands.every(([program,args])=>program==='/usr/bin/plutil'||program==='/bin/launchctl'&&args==='print'));
    assert.equal(status.label,'com.careerhub.public');
  }
});

test('another data folder, project, executable or orphaned registration is never presented as this workspace login service',async t=>{
  const f=await fixture(t),definition=launchAgentDefinition({root:APP_ROOT,dataRoot:f.dataRoot,nodePath:process.execPath,userHome:f.home});
  const variants=[{...definition,WorkingDirectory:path.join(f.root,'other-program')},{...definition,EnvironmentVariables:{...definition.EnvironmentVariables,CAREER_HUB_DATA_DIR:path.join(f.root,'other-data')}},{...definition,ProgramArguments:['/other/node',definition.ProgramArguments[1]]}];
  for(const prior of variants){const status=await backgroundServiceStatus(f.store,f.runtime,inspector(f,{installed:true,loaded:true,definition:prior}));assert.equal(status.state,'conflict');assert.equal(status.commands,null);assert.equal(status.runningInBackground,false);}
  const orphan=await backgroundServiceStatus(f.store,f.runtime,inspector(f,{loaded:true}));assert.equal(orphan.state,'conflict');assert.equal(orphan.commands,null);
  const unknown=await backgroundServiceStatus(f.store,f.runtime,inspector(f,{readError:Object.assign(Error('Denied'),{code:'EACCES'})}));assert.equal(unknown.state,'unknown');
  const denied=await backgroundServiceStatus(f.store,f.runtime,{readFile:async()=>{throw Object.assign(Error('Missing'),{code:'ENOENT'});},run:()=>({status:1,stderr:'Operation not permitted'})});assert.equal(denied.state,'unknown');
});

test('generated commands safely bind selected program, data and port without relying on the shell working directory',async t=>{
  const f=await fixture(t),folder=path.join(f.root,"project's `name` $(false)");await mkdir(folder);
  const node=path.join(folder,'capture-node'),capture=path.join(f.root,'captured.json');
  await writeFile(node,'#!'+process.execPath+'\nrequire("node:fs").writeFileSync(process.env.CAPTURE,JSON.stringify({args:process.argv.slice(2),data:process.env.CAREER_HUB_DATA_DIR,port:process.env.PORT}));\n',{mode:0o700});
  const runtime={...f.runtime,appRoot:folder,nodePath:node,dataRoot:path.join(f.root,"user's data"),origin:'http://127.0.0.1:5197'};
  const commands=backgroundServiceCommands(runtime);
  const result=spawnSync('/bin/sh',['-c',commands.install],{cwd:f.root,env:{...process.env,CAPTURE:capture},encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(await readFile(capture)),{args:[path.join(folder,'scripts/service-macos.mjs'),'install'],data:runtime.dataRoot,port:'5197'});
});

test('unsupported platforms do not run macOS commands and the webpage cannot install a service',async t=>{
  const f=await fixture(t),dependencies={run:()=>{throw Error('Must not run');},readFile:async()=>{throw Error('Must not read');}};
  const status=await backgroundServiceStatus(f.store,{...f.runtime,platform:'win32'},dependencies);assert.equal(status.supported,false);assert.equal(status.commands,null);
  const origin=f.runtime.origin,headers={origin,'content-type':'application/json','oai-authenticated-user-id':'local-owner','oai-authenticated-user-email':'owner@example.test'};
  const env={DB:f.store,AGENT_RUNTIME:{...f.runtime,platform:'linux'}};
  assert.equal((await localApi(new Request(origin+'/api/background-service'),env)).status,401);
  const r=await localApi(new Request(origin+'/api/background-service',{headers}),env);assert.equal(r.status,200);assert.equal((await r.json()).state,'unsupported');
  const post=await localApi(new Request(origin+'/api/background-service',{method:'POST',headers,body:'{}'}),env);assert.equal(post.status,405);
});
