import {getDoc,putDoc} from './store.mjs';
import {stage} from './domain.mjs';
import {retainProgressHistory} from './analytics.mjs';
const error=(message,status=400)=>{const e=new Error(message);e.status=status;throw e;};
const digest=async value=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(n=>n.toString(16).padStart(2,'0')).join('');
export async function synchronizeTracker({db,owner,input,current,validate}){
 if(input.complete!==true)error('A complete 2026 fall worksheet is required. Partial batches cannot replace the tracker.');
 if(!Number.isInteger(input.expectedVersion)||input.expectedVersion<0)error('Read the current backend revision before syncing.');
 if(!/^[a-f0-9]{64}$/.test(input.syncId||''))error('A deterministic SHA-256 sync ID is required.');
 const src=input.source||{};
 if(src.sheet!=='2026 fall'||!src.libraryFileId||!src.version||!/^[a-f0-9]{64}$/.test(src.sha256||''))error('Workbook identity, version, SHA-256, and the 2026 fall worksheet are required.');
 const expectedAuthority=current.source.libraryFileId||current.lastSync?.source.libraryFileId;
 if(expectedAuthority&&src.libraryFileId!==expectedAuthority)error('The workbook identity differs from the authoritative tracker.',409);
 const next=validate(input);
 const source={libraryFileId:src.libraryFileId,version:String(src.version),sha256:src.sha256,sheet:'2026 fall',name:next.source.name,modifiedAt:src.modifiedAt||''};
 const payloadHash=await digest(JSON.stringify({applications:next.applications,source}));
 if(current.lastSync?.id===input.syncId){if(current.lastSync.payloadHash!==payloadHash)error('This sync ID was already used for different data.',409);return {...current.lastSync.receipt,duplicate:true};}
 if(input.expectedVersion!==current._version)error('The backend changed. Re-read and reconcile before syncing.',409);
 if(/^\d+$/.test(source.version)&&/^\d+$/.test(String(current.source.version))&&Number(source.version)<Number(current.source.version))error('An older workbook version cannot overwrite newer data.',409);
 if(current.lastSync&&source.version===current.lastSync.source.version&&source.sha256!==current.lastSync.source.sha256)error('Workbook bytes changed without a new source version. Re-read the source.',409);
 const old=new Map(current.applications.map(a=>[a.id,a])),incoming=new Map(next.applications.map(a=>[a.id,a]));
 const missing=[...old.keys()].filter(id=>!incoming.has(id));
 if(missing.length)error(`${missing.length} existing applications are absent. Resolve identity changes or removals before syncing.`,409);
 const added=next.applications.filter(a=>!old.has(a.id));
 if(added.some(a=>stage(a.rawStatus)==='unknown'))error('A new application lacks a supported confirmed status. Keep it pending review.');
 const statusChanges=next.applications.filter(a=>old.has(a.id)&&old.get(a.id).rawStatus!==a.rawStatus).map(a=>({applicationId:a.id,from:old.get(a.id).rawStatus,to:a.rawStatus}));
 const changed=next.applications.filter(a=>old.has(a.id)&&JSON.stringify(a)!==JSON.stringify(old.get(a.id))).length;
 const completedAt=new Date().toISOString();
 const receipt={syncId:input.syncId,revision:current._version+1,completedAt,applicationCount:next.applications.length,newApplications:added.length,statusChanges:statusChanges.length,changedApplications:changed,sourceVersion:source.version,duplicate:false};
 const saved={...retainProgressHistory(current,next),source:{...next.source,...source,kind:'agent_sync',note:'Synced from the authoritative 2026 fall workbook. The webpage does not write back to Excel.'},lastSync:{id:input.syncId,payloadHash,source,receipt,statusChanges}};
 await putDoc(db,owner,'snapshot','current',saved,input.expectedVersion);
 return receipt;
}
export async function revisionManifest(db,owner,current){
 const summary=db?.summary?await db.summary():db?await db.prepare('SELECT COUNT(*) AS records, COALESCE(SUM(version),0) AS versions, MAX(updated_at) AS updatedAt FROM documents WHERE owner=?').bind(owner).first():null;
 return {revision:current._version,token:`${current._version}:${summary?.records||0}:${summary?.versions||0}:${summary?.updatedAt||''}`,lastSync:current.lastSync?.receipt||null,sourceVersion:current.source.version,applicationCount:current.applications.length};
}
