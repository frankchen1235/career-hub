// Storage fallback for browsers that prohibit IndexedDB on downloaded files.
// This adapter is intentionally session-only and is labeled that way in the UI.
export function sessionDatabase(){
 const records=new Map();const key=(owner,kind,id)=>JSON.stringify([owner,kind,id]);
 return {prepare(sql){return {bind(...args){const matching=()=>[...records.values()].filter(r=>r.owner===args[0]&&r.kind===args[1]&&(args.length<3||r.id===args[2])).sort((a,b)=>b.updated_at.localeCompare(a.updated_at));return {
  async first(){return matching()[0]??null;},
  async all(){return {results:matching()};},
  async run(){const [owner,kind,id,payload,updated_at,expected]=args;const k=key(owner,kind,id),old=records.get(k);if((!old&&expected!==0)||(old&&old.version!==expected))return {meta:{changes:0}};records.set(k,{owner,kind,id,payload,updated_at,version:old?old.version+1:1});return {meta:{changes:1}};}
 };}};}};
}
