// DSH persists context but ACP resume does not replay it. Supply read-only ACP
// load history from the same native session; never send it back to the model.
import fs from 'node:fs';import path from 'node:path';import {zstdDecompressSync} from 'node:zlib';
const marker='\n[快照结束]\n请依据以上证据回答随后用户问题。';
export function decodeRecords(buffer){
 let offset=0,total=0;const chunks=[];
 while(offset<buffer.length){
  const {buffer:plain,engine}=zstdDecompressSync(buffer.subarray(offset),{info:true,maxOutputLength:64*1024*1024});
  if(engine.bytesWritten<=0)throw Error('Invalid session frame');
  total+=plain.length;if(total>64*1024*1024)throw Error('Session replay exceeds limit');
  chunks.push(plain);offset+=engine.bytesWritten;
 }
 return Buffer.concat(chunks).toString('utf8').split('\n').filter(Boolean).map(JSON.parse);
}
export function replayMessages(rows,binding,sessionId){
 const header=rows[0];
 if(header?.type!=='session'||header.version!==4||header.id!==sessionId||header.cwd!==binding.cwd)throw Error('Native history scope mismatch');
 const result=[];
 for(const row of rows){
  let text='',role,id;
  if(row.type==='user/message'&&row.data?.source?.kind==='user'){
   role='user';id=row.data.id;text=(row.data.content??[]).filter(p=>p.type==='text').map(p=>p.text).join('\n');
   if(text.startsWith('你是东厂 · 哨兵')){
    const at=text.indexOf(marker);if(at<0)continue;text=text.slice(at+marker.length);
   }
  }else if(row.type==='assistant/message'){
   role='assistant';id=`${sessionId}:${row.seq}`;
   text=(row.data?.message?.content??[]).filter(p=>p.type==='text').map(p=>p.text).join('\n');
  }
  if(text)result.push({role,id,text,at:row.time});
 }
 return result;
}
export function readNativeHistory(home,binding,sessionId){
 if(!/^[a-f0-9]{8}-[a-f0-9-]{27}$/.test(sessionId??''))throw Error('Invalid native session ID');
 const base=path.join(home,'sessions'),matches=[];
 for(const dir of fs.readdirSync(base,{withFileTypes:true})){
  if(!dir.isDirectory())continue;
  const file=path.join(base,dir.name,sessionId,'session.v4.jsonl.zstd');
  if(fs.existsSync(file))matches.push(file);
 }
 if(matches.length!==1)throw Error('Missing or ambiguous native session history');
 const file=matches[0];if(fs.statSync(file).size>64*1024*1024)throw Error('Session replay exceeds limit');
 return replayMessages(decodeRecords(fs.readFileSync(file)),binding,sessionId);
}
export function replayUpdates(sessionId,messages){
 return messages.map(m=>({jsonrpc:'2.0',method:'session/update',params:{sessionId,update:{
  sessionUpdate:m.role==='user'?'user_message_chunk':'agent_message_chunk',content:{type:'text',text:m.text},
  _meta:{messageId:m.id,timestamp:new Date(m.at).toISOString()}
 }}}));
}
