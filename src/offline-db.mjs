export async function openOfflineDatabase(){
 const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('career-hub-public-demo',1);r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains('documents'))r.result.createObjectStore('documents',{keyPath:'key'});};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
 const key=(owner,kind,id)=>JSON.stringify([owner,kind,id]);
 const read=async(sql,args)=>{const rows=await new Promise((resolve,reject)=>{const r=db.transaction('documents','readonly').objectStore('documents').getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});return rows.filter(r=>r.owner===args[0]&&r.kind===args[1]&&(args.length<3||r.id===args[2])).sort((a,b)=>b.updated_at.localeCompare(a.updated_at));};
 return {prepare(sql){return {bind(...args){return {
  async first(){return (await read(sql,args))[0]??null;},
  async all(){return {results:await read(sql,args)};},
  async run(){return new Promise((resolve,reject)=>{const [owner,kind,id,payload,updated_at,expected]=args;const tx=db.transaction('documents','readwrite'),store=tx.objectStore('documents'),r=store.get(key(owner,kind,id));let changes=0;r.onsuccess=()=>{const old=r.result;if((!old&&expected===0)||(old&&old.version===expected)){store.put({key:key(owner,kind,id),owner,kind,id,payload,updated_at,version:old?old.version+1:1});changes=1;}};tx.oncomplete=()=>resolve({meta:{changes}});tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}
 };}};}};
}
