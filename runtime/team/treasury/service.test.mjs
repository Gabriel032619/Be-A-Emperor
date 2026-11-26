import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {Treasury,write,read} from './service.mjs';
import {updateSettings} from './settings.mjs';
function fixture(t,remaining=100){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'treasury-service-')),root=path.join(tmp,'home/teams/team'),home=path.join(root,'treasury');t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 write(path.join(home,'config.json'),{runs:['r'],installedAt:new Date().toISOString()});
 write(path.join(root,'../../config.json'),{daemon:{agentProfiles:[{id:'team-treasury',name:'户部 · 司库',provider:'team-treasury-deepseek',model:'live/model',featureValues:{auto_accept:true}}]}});
 write(path.join(root,'../../shared-api.json'),{apiBaseUrl:'https://gateway.example.invalid/v1',apiKey:'fixture-only'});
 const board={run_id:'r',workspace:'w',project:'/project',agents:{lead:{agentId:'l'}},tasks:{done:{status:'verified_done'}}};const boardFile=path.join(root,'runs/r/state.json');write(boardFile,board);const before=fs.readFileSync(boardFile,'utf8');
 const created=[],sent=[];const c={close:async()=>{},sendMessage:async(id,prompt,options)=>{sent.push({id,prompt,options});}};
 const api={workspaces:{ref:()=>({agents:{create:async input=>{created.push(input);return {current:()=>({id:input.agentId,cwd:'/project',workspaceId:'w',status:'idle',labels:{...input.labels,'paseo.parent-agent-id':input.parent}})};}}})}};
 const service=new Treasury(c,api,home);service.connected=true;service.agents.set('l',{id:'l',status:'running'});
 let value=remaining;service.reader={read:async()=>({status:'ok',stale:false,currency:{type:'CNY'},remaining:value,checkedAt:new Date().toISOString(),sourceUrl:'https://gateway.example.invalid/quota_manager/'})};service.review=async()=>null;service.balances={read:async()=>({status:'ok',channels:[{id:'shared',origin:'https://gateway.example.invalid',kind:'gateway',...await service.reader.read()}]})};
 return {service,created,sent,home,setValue:x=>{value=x;},unchanged:()=>fs.readFileSync(boardFile,'utf8')===before};
}
async function drained(s){for(let i=0;i<50&&s.jobs.size;i++)await new Promise(r=>setTimeout(r,5));assert.equal(s.jobs.size,0);}
test('enrolls one genuine child using the profile, without modifying business state or messaging the lead',async t=>{
 const f=fixture(t);await f.service.poll();await f.service.poll();assert.equal(f.created.length,1);assert.equal(f.created[0].parent,'l');assert.equal(f.created[0].config.provider,'team-treasury-deepseek/live/model');assert.deepEqual(f.created[0].config.featureValues,{auto_accept:true});assert.equal(f.sent.length,0);assert.ok(f.unchanged());
});
test('low balance fallback reaches a running lead without interruption and is deduplicated',async t=>{
 const f=fixture(t,49);await f.service.poll();await drained(f.service);assert.equal(f.sent.length,1);assert.equal(f.sent[0].id,'l');assert.equal(f.sent[0].options.activeTurnBehavior,'steer');
 await f.service.poll();await drained(f.service);assert.equal(f.sent.length,1);assert.equal(read(path.join(f.home,'state.json')).incidents[0].status,'sent');assert.ok(f.unchanged());
});
test('revalidates after model review and suppresses an already recovered balance',async t=>{
 const f=fixture(t,49);f.service.review=async()=>{f.setValue(60);return '旧额度复核';};await f.service.poll();await drained(f.service);assert.equal(f.sent.length,0);assert.equal(f.service.state.incidents[0].status,'recovered');assert.equal(f.service.state.channelStates.shared.episode,null);
});
test('disconnection does not dispatch or create employees',async t=>{const f=fixture(t,0);f.service.connected=false;await f.service.poll();assert.equal(f.sent.length,0);assert.equal(f.created.length,0);});
test('settings changes are read without restarting and custom threshold reaches the notification',async t=>{
 const f=fixture(t,60);await f.service.poll();assert.equal(f.sent.length,0);updateSettings(f.home,{thresholdCny:80,expectedRevision:0});await f.service.poll();await drained(f.service);assert.equal(f.sent.length,1);assert.match(f.sent[0].prompt,/¥80.00/);assert.equal(read(path.join(f.home,'HEALTH.json')).thresholdCny,80);
});
test('disabling or lowering threshold while model review is in flight suppresses the obsolete notification',async t=>{
 for(const patch of [{enabled:false},{thresholdCny:40}]){const f=fixture(t,49);f.service.review=async()=>{updateSettings(f.home,{...patch,expectedRevision:0});return '旧复核';};await f.service.poll();await drained(f.service);assert.equal(f.sent.length,0);assert.equal(f.service.state.incidents[0].status,'superseded');}
});

test('official channel uses its own threshold in delivery and honors in-flight policy changes',async t=>{
 const f=fixture(t,49.91),origin='https://api.deepseek.com';updateSettings(f.home,{channelOrigin:origin,thresholdCny:5,expectedRevision:0});
 f.service.balances={read:async()=>({status:'ok',channels:[{id:'deepseek',origin,kind:'gateway',...await f.service.reader.read()}]})};
 await f.service.poll();await drained(f.service);assert.equal(f.sent.length,0);
 f.setValue(4.99);await f.service.poll();await drained(f.service);assert.equal(f.sent.length,1);assert.match(f.sent[0].prompt,/api.deepseek.com/);assert.match(f.sent[0].prompt,/¥5.00/);assert.doesNotMatch(f.sent[0].prompt,/¥50.00/);
});
