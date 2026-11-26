import test from 'node:test';import assert from 'node:assert/strict';import {plan,deliver,THRESHOLD,INTERVAL_MS} from './core.mjs';
const now=Date.parse('2026-11-26T04:00:00Z'),bindings=[{runId:'r',leadId:'l',agentId:'t'}];
const q=(remaining,extra={})=>({status:'ok',stale:false,currency:{type:'CNY'},remaining,checkedAt:new Date(now).toISOString(),sourceUrl:'https://gateway.example.invalid/quota_manager/',...extra});
const step=(state,quota,scope='scope')=>plan(state,{quota,scope,bindings,now});
test('custom thresholds, pause/resume and same-value policy preserve correct episodes',()=>{
 const custom=(state,threshold,enabled=true)=>plan(state,{quota:q(60),scope:'s',bindings,now,threshold,enabled});
 let r=custom({},80);assert.equal(r.due.length,1);assert.equal(r.state.incidents[0].threshold,80);
 r.state.incidents[0].status='sent';assert.equal(custom(r.state,80).due.length,0);
 let s=custom(r.state,50).state;assert.equal(s.mode,'watching');assert.equal(s.episode,null);
 s=custom(s,80,false).state;assert.equal(s.mode,'disabled');assert.equal(s.episode,null);
 assert.equal(custom(s,80).due.length,1);
});
test('strict threshold, persistent deduplication and recovery rearming',()=>{
 assert.equal(THRESHOLD,50);assert.equal(INTERVAL_MS,120000);let s=step({},q(50)).state;assert.equal(s.mode,'watching');
 let r=step(s,q(49.99));assert.equal(r.due.length,1);s=JSON.parse(JSON.stringify(r.state));s.incidents[0].status='sent';
 assert.equal(step(s,q(30)).due.length,0);s=step(s,q(50)).state;
 // A later crossing has a later observation, making a fresh episode identity.
 r=step(s,q(49,{checkedAt:new Date(now+1).toISOString()}));assert.equal(r.due.length,1);
});
test('unknown, stale, wrong-currency and unlimited balances cannot trigger or rearm',()=>{
 const low=step({},q(1)).state;
 for(const bad of [q(0,{status:'error'}),q(0,{stale:true}),q(0,{currency:{type:'USD'}}),q(0,{checkedAt:new Date(now-180000).toISOString()})]){
  const r=step(low,bad);assert.equal(r.due.length,0);assert.equal(r.state.episode,low.episode);
 }
 assert.equal(step({},q(0,{unlimited:true})).due.length,0);
 assert.equal(step(low,q(40),'new-key').due.length,1);
});
test('delivery is claimed first, uses non-interrupting send and persists deduplication',async()=>{
 const i=step({},q(49)).state.incidents[0];let saved=false,sends=0;
 await deliver(i,{quota:q(49),report:'余额低于阈值，请告知用户。',save:async()=>{saved=true;},send:async(id,prompt,opts)=>{
  assert.ok(saved);assert.equal(i.status,'sending');assert.equal(id,'l');assert.equal(opts.activeTurnBehavior,'steer');assert.match(prompt,/¥49.00/);assert.match(prompt,/用户已明确要求/);sends++;
 }});assert.equal(i.status,'sent');await deliver(i,{save:async()=>{},send:async()=>{sends++;}});assert.equal(sends,1);
});
test('model unavailable still sends authoritative facts; unknown transport never blindly repeats',async()=>{
 const i=step({},q(0)).state.incidents[0];let count=0;
 const deps={quota:q(0),report:null,save:async()=>{},send:async(_id,prompt)=>{count++;assert.match(prompt,/模型复核暂不可用/);assert.match(prompt,/¥0.00/);throw Error('transport lost');}};
 await deliver(i,deps);assert.equal(i.status,'delivery_unknown');await deliver(i,deps);assert.equal(count,1);
});
