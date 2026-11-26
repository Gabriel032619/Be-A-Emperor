import fs from 'node:fs';import path from 'node:path';import readline from 'node:readline';
export async function readKimiCompaction(file,afterAt){
 const start=Date.parse(afterAt);if(!Number.isFinite(start))throw Error('invalid compaction submission time');
 const stream=fs.createReadStream(file),lines=readline.createInterface({input:stream,crlfDelay:Infinity});let begin=null,applied=null,terminal=null;
 try{for await(const line of lines){let r;try{r=JSON.parse(line);}catch{continue;}if(r.time<start||r.agentId!=='main')continue;
  if(r.type==='full_compaction.begin'){begin={type:r.type,time:r.time};applied=null;terminal=null;}
  if(begin&&r.type==='context.apply_compaction')applied={time:r.time,tokensBefore:r.tokensBefore,tokensAfter:r.tokensAfter,compactedCount:r.compactedCount};
  if(begin&&['full_compaction.complete','full_compaction.cancel'].includes(r.type))terminal={type:r.type,time:r.time};
 }}finally{lines.close();stream.destroy();}
 return {source:file,begin,applied,terminal,state:terminal?.type==='full_compaction.complete'&&applied?'completed':terminal?.type==='full_compaction.cancel'?'cancelled':begin?'running':'unobserved'};
}
export function kimiWirePath(sessionId,base='__KIMI_HOME__/sessions'){
 if(!/^session_[a-zA-Z0-9_-]+$/.test(sessionId))throw Error('invalid Kimi native session ID');
 const files=fs.readdirSync(base,{withFileTypes:true}).filter(d=>d.isDirectory()).map(d=>path.join(base,d.name,sessionId,'agents/main/wire.jsonl')).filter(fs.existsSync);if(files.length!==1)throw Error('Kimi compaction source missing or ambiguous');return files[0];
}
export async function waitForKimiCompaction(file,at,{timeoutMs=1800000,intervalMs=5000,now=Date.now,sleep=ms=>new Promise(r=>setTimeout(r,ms)),onSample=()=>{}}={}){
 const start=now();let sample;
 do{sample=await readKimiCompaction(file,at);await onSample(sample);if(['completed','cancelled'].includes(sample.state))return sample;if(now()-start>=timeoutMs)return sample;await sleep(intervalMs);}while(true);
}
