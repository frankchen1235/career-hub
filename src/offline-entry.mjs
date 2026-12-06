import {handleApi} from '../server/api.mjs';
import {openOfflineDatabase} from './offline-db.mjs';
import {sessionDatabase} from './session-db.mjs';
// A blocked or stalled browser storage request must never block the dashboard.
const storage=Promise.race([openOfflineDatabase(),new Promise((_,reject)=>setTimeout(()=>reject(Error('Browser storage unavailable')),2000))]);
const ready=storage.then(DB=>({DB,OWNER_EMAIL:'owner@example.test',OFFLINE_PREVIEW:true,OFFLINE_STORAGE:'indexeddb'})).catch(()=>({DB:sessionDatabase(),OWNER_EMAIL:'owner@example.test',OFFLINE_PREVIEW:true,OFFLINE_STORAGE:'session'}));
window.fetch=async(path,options={})=>{
 if(typeof path==='string'&&path.startsWith('/api/')){
  const env=await ready;const origin='https://offline.career-desk.invalid';const headers=new Headers(options.headers);headers.set('oai-authenticated-user-id','offline-owner');headers.set('oai-authenticated-user-email',env.OWNER_EMAIL);if(options.method==='POST')headers.set('origin',origin);
  return handleApi(new Request(origin+path,{...options,headers}),env);
 }
 throw Error('Network connections are disabled in the offline edition.');
};
import('./main.jsx').catch(()=>{const el=document.getElementById('startup-status');if(el)el.textContent='Interactive controls could not start. The application overview is still shown below. Open this downloaded file in a current browser.';});
