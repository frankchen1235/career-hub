import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {after} from 'node:test';

// Keep package resolution local and remove the test bundle after this process.
const dir=await mkdtemp(fileURLToPath(new URL('../node_modules/.inbox-test-',import.meta.url)));
after(()=>rm(dir,{recursive:true,force:true}));
const built=await build({stdin:{contents:"export * from './src/recruiting-inbox.jsx'; export {WorkspaceTimeContext} from './src/workspace-settings.jsx';",resolveDir:fileURLToPath(new URL('..',import.meta.url))},bundle:true,write:false,format:'esm',platform:'node',packages:'external',jsx:'automatic'});
await writeFile(dir+'/inbox.mjs',built.outputFiles[0].text);
const {RecruitingInbox,RecruitingEventFields,recruitingDateError,WorkspaceTimeContext}=await import(pathToFileURL(dir+'/inbox.mjs'));
const now=Date.parse('2026-12-11T12:00:00Z');
const base={id:'demo-event',applicationId:'demo-app',company:'Example Systems',role:'Engineer',format:'live',matchState:'linked',state:'scheduled',stage:'interview',subject:'Demo interview',receivedAt:'2026-12-10T12:00:00Z',scheduledAt:'2027-01-15T18:00:00Z',endsAt:'2027-01-15T19:00:00Z'};
const render=(events,filter='all')=>renderToStaticMarkup(React.createElement(WorkspaceTimeContext.Provider,{value:'Asia/Tokyo'},React.createElement(RecruitingInbox,{events,filter,applications:[{id:'demo-app',sheet:'Demo campaign'}]})));
test('inbox renders workspace timezone, source status and live practice only for current human invitations',t=>{
  t.mock.method(Date,'now',()=>now);
  const html=render([base]);
  assert.match(html,/Recruiting email filters/);assert.match(html,/Asia\/Tokyo/);assert.match(html,/Jan 16, 2027/);assert.match(html,/Prepare &amp; practice/);assert.match(html,/Demo campaign/);
  assert.match(html,/Automatic mailbox checks are not configured/);assert.doesNotMatch(html,/Mailbox checked|run hourly/);
  for(const e of [{...base,format:'recorded'},{...base,matchState:'review'},{...base,state:'completed'},{...base,scheduledAt:'2026-12-01T18:00:00Z',endsAt:null}])assert.doesNotMatch(render([e]),/Prepare &amp; practice/);
});
test('expired assessments overlap Needs review and Past; empty type views offer a useful next step',t=>{
  t.mock.method(Date,'now',()=>now);
  const e={...base,subject:'Demo expired assessment',format:'assessment',matchState:'review',dueAt:'2026-12-10T12:00:00Z'};
  assert.match(render([e],'past'),/Demo expired assessment/);assert.match(render([e],'review'),/Demo expired assessment/);
  assert.match(render([e],'past'),/completion unconfirmed/);assert.doesNotMatch(render([e],'assessment'),/<h3 class="email-subject">/);assert.match(render([e],'assessment'),/No items in this view/);
});
test('review fields expose deadlines, receipts and explicit completion without accepting guessed timezones',()=>{
  const html=renderToStaticMarkup(React.createElement(RecruitingEventFields,{form:base,setForm:()=>{}}));
  for(const text of ['Appointment start','Appointment end','Deadline','Date note','received','expired'])assert.ok(html.includes(text));
  assert.match(recruitingDateError({...base,dueAt:'2027-01-15T10:00:00'}),/timezone/);
  assert.match(recruitingDateError({...base,endsAt:'2027-01-15T17:00:00Z'}),/end time/);
  assert.equal(recruitingDateError({...base,dueAt:'2027-01-15T10:00:00-08:00'}),'');
});
