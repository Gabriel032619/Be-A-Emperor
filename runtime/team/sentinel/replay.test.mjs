import test from 'node:test';import assert from 'node:assert/strict';import {zstdCompressSync} from 'node:zlib';
import {decodeRecords,replayMessages,replayUpdates} from './replay.mjs';
const header={type:'session',version:4,id:'native',cwd:'/project'};
test('read every concatenated zstd frame, including compacted earlier turns',()=>{
 const rows=[header,{type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:'question'}]}}];
 assert.deepEqual(decodeRecords(Buffer.concat(rows.map(r=>zstdCompressSync(JSON.stringify(r)+'\n')))),rows);
});
test('replay user questions and answers while omitting injected snapshots and internal summaries',()=>{
 const rows=[header,
  {type:'user/message',time:1,data:{id:'q',source:{kind:'user'},content:[{type:'text',text:'你是东厂 · 哨兵\nPRIVATE SNAPSHOT\n[快照结束]\n请依据以上证据回答随后用户问题。进度如何'}]}},
  {type:'user/message',time:2,data:{source:{kind:'compact-checkpoint'},content:[{type:'text',text:'PRIVATE SUMMARY'}]}},
  {type:'assistant/message',seq:3,time:3,data:{message:{content:[{type:'reasoning',text:'PRIVATE THOUGHT'},{type:'text',text:'当前空闲'}]}}}];
 const messages=replayMessages(rows,{cwd:'/project'},'native');assert.deepEqual(messages.map(m=>m.text),['进度如何','当前空闲']);
 const updates=replayUpdates('native',messages);assert.equal(updates[0].params.update.sessionUpdate,'user_message_chunk');assert.equal(updates[1].params.update.sessionUpdate,'agent_message_chunk');
 assert.ok(!JSON.stringify(updates).includes('PRIVATE'));
});
test('foreign native session or project is never replayed',()=>{
 assert.throws(()=>replayMessages([header],{cwd:'/other'},'native'),/scope/);
 assert.throws(()=>replayMessages([header],{cwd:'/project'},'foreign'),/scope/);
});
