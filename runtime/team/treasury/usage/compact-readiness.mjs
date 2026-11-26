// Mechanical archive catch-up only. No model calls, mutation, or relaxed checks.
export const freshnessFlags=['verified','isLatest','liveBoardMatches','sourceHeadsCurrent','liveConnected'];
export function cursorCaughtUp(archived,live){
 return !!archived&&!!live&&typeof live.epoch==='string'&&archived.epoch===live.epoch&&Number.isSafeInteger(live.seq)&&Number.isSafeInteger(archived.seq)&&archived.seq>=live.seq;
}
export async function waitForArchive(probe,{timeoutMs=45000,intervalMs=2000,now=Date.now,sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 const started=now();let attempts=0,last;
 for(;;){
  // Probe exceptions (identity, busy, integrity failures) are never retried.
  const sample=await probe();attempts++;
  const failed=freshnessFlags.filter(k=>sample[k]!==true);
  if(!cursorCaughtUp(sample.archivedCursor,sample.targetCursor))failed.push('targetTimelineNotArchived');
  last={...sample,failed,attempts,waitedMs:now()-started};
  if(!failed.length)return last;
  if(now()-started>=timeoutMs){const error=new Error('archive catch-up timed out: '+JSON.stringify(last));error.diagnostics=last;throw error;}
  await sleep(Math.min(intervalMs,Math.max(0,timeoutMs-(now()-started))));
 }
}
