export function startLiveSync({readManifest,refresh,onStatus=()=>{},isVisible=()=>true,intervalMs=15000,schedule=setInterval,cancel=clearInterval}){
 let stopped=false,running=false,lastToken=null;
 async function check(){
  if(stopped||running||!isVisible())return;
  running=true;
  try{const meta=await readManifest();if(stopped)return;if(meta.token!==lastToken){await refresh(meta);if(stopped)return;lastToken=meta.token;}onStatus({state:'connected',checkedAt:new Date().toISOString(),lastSync:meta.lastSync});}
  catch(e){if(!stopped)onStatus({state:'error',message:e.message});}
  finally{running=false;}
 }
 const timer=schedule(check,intervalMs);check();
 return {check,stop(){stopped=true;cancel(timer);}};
}
