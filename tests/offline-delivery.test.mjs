import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import {sessionDatabase} from '../src/session-db.mjs';
import {putDoc,getDoc} from '../server/store.mjs';
const html=await readFile(new URL('../outputs/CareerHub.html',import.meta.url),'utf8');
const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
test('offline file contains the real dashboard before JavaScript execution',()=>{
 const markup=html.split('<script>')[0];
 assert.match(markup,/<h1>Application overview<\/h1>/);
 assert.match(markup,/8/);assert.match(markup,/<table>/);assert.match(markup,/Recent applications/);
 assert.ok(!markup.includes('<div id="root"></div>'));
 assert.match(markup,/2026 fall/i);assert.ok(!html.includes('无法加载对话历史记录'));
});
test('downloaded edition uses self-contained classic scripts without module loading',()=>{
 assert.equal(scripts.length,2);assert.ok(!html.includes('<script type="module">'));assert.ok(!html.includes('<script src='));
 for(const [i,s] of scripts.entries())assert.doesNotThrow(()=>new vm.Script(s,{filename:'offline-'+i+'.js'}));
});
test('blocked IndexedDB still allows the compiled offline engine to load and practice',async()=>{
 const context=vm.createContext({console,Request,Response,Headers,URL,Blob,AbortSignal,TextEncoder,TextDecoder,crypto:webcrypto,document:{getElementById:()=>null},setTimeout:(fn,n)=>{const t=setTimeout(fn,n);t.unref();return t;},clearTimeout,indexedDB:{open(){throw Error('Storage blocked by browser');}}});
 context.window=context;
 for(const s of scripts)new vm.Script(s).runInContext(context);
 const state=await (await context.fetch('/api/state')).json();
 assert.equal(state.snapshot.applications.length,8);assert.equal(state.connections.storage,'session');assert.equal(state.connections.database,true);
 const a=state.snapshot.applications[0];
 const s=await (await context.fetch('/api/session/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:'offline-regression-test',applicationId:a.id,focus:'technical',engine:'guided'})})).json();
 assert.equal(s._version,1);assert.ok(s.current.question);
 const answer=await context.fetch('/api/session/answer',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:s.id,requestId:'offline-answer-regression',expectedVersion:1,answer:'I built a pipeline, tested its output, and reduced processing time by 20 percent.'})});
 assert.equal(answer.status,200);assert.equal((await answer.json()).turns.length,1);
 await assert.rejects(context.fetch('https://example.com/'),/disabled/);
});
test('fallback storage preserves optimistic concurrency without claiming durable storage',async()=>{
 const db=sessionDatabase();await putDoc(db,'owner','context','a',{notes:'current'},0);
 await assert.rejects(putDoc(db,'owner','context','a',{notes:'stale'},0),e=>e.status===409);
 assert.equal((await getDoc(db,'owner','context','a')).notes,'current');
 await assert.rejects(putDoc(db,'owner','context','missing',{notes:'bad'},4),e=>e.status===409);
});
