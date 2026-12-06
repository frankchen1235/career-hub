export async function getDoc(db,owner,kind,id){if(db.getDoc)return db.getDoc(owner,kind,id);const r=await db.prepare('SELECT payload, version FROM documents WHERE owner=? AND kind=? AND id=?').bind(owner,kind,id).first();return r?{...JSON.parse(r.payload),_version:r.version}:null;}
export async function listDocs(db,owner,kind){if(db.listDocs)return db.listDocs(owner,kind);const r=await db.prepare('SELECT payload, version FROM documents WHERE owner=? AND kind=? ORDER BY updated_at DESC').bind(owner,kind).all();return r.results.map(r=>({...JSON.parse(r.payload),_version:r.version}));}
export async function putDoc(db,owner,kind,id,value,expected=0){
 if(db.putDoc)return db.putDoc(owner,kind,id,value,expected);
 const now=new Date().toISOString();const {_version,...payload}=value;
 const r=await db.prepare('INSERT INTO documents(owner,kind,id,payload,version,updated_at) SELECT ?,?,?,?,1,? WHERE ?=0 OR EXISTS(SELECT 1 FROM documents WHERE owner=? AND kind=? AND id=?) ON CONFLICT(owner,kind,id) DO UPDATE SET payload=excluded.payload,version=documents.version+1,updated_at=excluded.updated_at WHERE documents.version=?').bind(owner,kind,id,JSON.stringify(payload),now,expected,owner,kind,id,expected).run();
 if(!r.meta?.changes){const e=new Error('This record changed in another session. Refresh and try again.');e.status=409;throw e;}
 return {...payload,_version:expected+1};
}
