import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {analyzeApplications} from '../server/analytics.mjs';
const dir=await mkdtemp(fileURLToPath(new URL('../node_modules/.channel-ui-',import.meta.url)));after(()=>rm(dir,{recursive:true,force:true}));
const compiled=await build({stdin:{contents:"export {AnalyticsDashboard} from './src/analytics.jsx'; export {ApplicationForm} from './src/local-workspace.jsx'; export {MailboxSyncCard,mailboxTask} from './src/mailbox-sync.jsx'; export {WorkspaceTimeContext} from './src/workspace-settings.jsx';",resolveDir:fileURLToPath(new URL('..',import.meta.url))},bundle:true,write:false,format:'esm',platform:'node',packages:'external',jsx:'automatic'});
await writeFile(dir+'/ui.mjs',compiled.outputFiles[0].text);const {AnalyticsDashboard,ApplicationForm,MailboxSyncCard,mailboxTask,WorkspaceTimeContext}=await import(pathToFileURL(dir+'/ui.mjs'));
const render=(Component,props)=>renderToStaticMarkup(React.createElement(WorkspaceTimeContext.Provider,{value:'Asia/Tokyo'},React.createElement(Component,props)));
test('channel choices and channel analysis are visible without overwriting original source',()=>{
  const html=render(ApplicationForm,{initial:{source:'LinkedIn Easy Apply',channel:'indeed'},resumes:[],campaigns:['Demo'],defaultCampaign:'Demo'});
  assert.match(html,/Job-search channel/);assert.match(html,/value="indeed" selected/);assert.match(html,/value="LinkedIn Easy Apply"/);
  const analysis=render(AnalyticsDashboard,{analysis:analyzeApplications([{id:'demo-app',label:'Example Engineer',source:'Handshake',rawStatus:'oa_completed'}]),onSelect:()=>{}});
  for(const text of ['By channel','Analysis channel','LinkedIn','Handshake','Indeed','OA completion'])assert.ok(analysis.includes(text));
});
test('mailbox setup never claims scanned coverage or an installed schedule',()=>{
  const html=render(MailboxSyncCard,{sync:{activeCampaign:'Demo',scopes:[{campaign:'Demo',state:'setup'}]}});
  assert.match(html,/Initial coverage start/);assert.match(html,/No mailbox schedule has been verified/);assert.doesNotMatch(html,/Verified through/);
});
test('mailbox UI exposes timezone-aware coverage and original pending IDs, without pending success',t=>{
  t.mock.method(Date,'now',()=>Date.parse('2026-12-11T12:00:00Z'));
  const status={campaign:'Demo',baseline:'2026-12-01T00:00:00Z',checkedThrough:'2026-12-10T18:00:00Z',lastSuccessAt:'2026-12-11T11:59:00Z',pending:1,failed:1,outstandingRequests:[{requestId:'demo-pending',state:'pending',scanFrom:'2026-12-10T00:00:00Z',scanThrough:'2026-12-11T00:00:00Z'},{requestId:'demo-conflict',state:'needs_review',reason:'Exact role conflict.'}]};
  const html=render(MailboxSyncCard,{sync:{activeCampaign:'Demo',scopes:[status]},request:()=>{}});
  for(const text of ['demo-pending','demo-conflict','Retry saved batch','Exact role conflict.','Dec 11, 2026, 3:00 AM','independent Gmail audit'])assert.ok(html.includes(text),text);
  assert.doesNotMatch(html,/Saved mailbox coverage is current/);
  const task=mailboxTask(status);assert.match(task,/"Demo"/);assert.match(task,/allPagesComplete=true/);assert.match(task,/Never send\/reply/);assert.match(task,/does not authorize creating or changing a recurring schedule/);
});
