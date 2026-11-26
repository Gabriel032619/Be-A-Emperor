import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {planChannels} from './channels.mjs';import {plan} from './core.mjs';import {readSettings,updateSettings,channelPolicy} from './settings.mjs';import {TeamConfigService} from '../configuration/service.mjs';
const now=Date.now(),bindings=[{runId:'run-a',leadId:'lead-a',agentId:'treasury-a'}],sharedOrigin='https://gateway.example.invalid',deepOrigin='https://api.deepseek.com';
const settings={thresholdCny:50,enabled:true,channels:{[deepOrigin]:{thresholdCny:5,enabled:true}}};
const quota=(id,origin,remaining)=>({id,origin,kind:'gateway',status:'ok',stale:false,currency:{type:'CNY',symbol:'¥'},remaining,checkedAt:new Date(now).toISOString()});
const run=(state,channels,custom=settings)=>planChannels(state,{channels,settings:custom,bindings,sharedScope:'shared-key-fingerprint',sharedOrigin,now});
test('each channel has its own threshold; exact threshold is not low',()=>{
 let s=run({},[quota('shared',sharedOrigin,60),quota('deep',deepOrigin,49.91)]);assert.equal(s.incidents.length,0);
 s=run(s,[quota('shared',sharedOrigin,49),quota('deep',deepOrigin,5)]);assert.equal(s.incidents.length,1);assert.equal(s.incidents[0].channelOrigin,sharedOrigin);assert.equal(s.incidents[0].threshold,50);
 s=run(s,[quota('shared',sharedOrigin,49),quota('deep',deepOrigin,4.99)]);assert.equal(s.incidents.length,2);assert.equal(s.incidents.find(i=>i.channelId==='deep').threshold,5);
});
test('channel episodes persist and policy changes do not rearm other channels',()=>{
 let s=run({},[quota('shared',sharedOrigin,40),quota('deep',deepOrigin,4)]);for(const i of s.incidents)i.status='sent';const sharedId=s.incidents[0].id;
 s=run(JSON.parse(JSON.stringify(s)),[quota('shared',sharedOrigin,39),quota('deep',deepOrigin,3.9)]);assert.equal(s.incidents.length,2);assert(s.incidents.every(i=>i.status==='sent'));
 s=run(s,[quota('shared',sharedOrigin,39),quota('deep',deepOrigin,3.9)],{...settings,channels:{[deepOrigin]:{thresholdCny:3,enabled:true}}});assert.equal(s.channelStates.deep.mode,'watching');assert.equal(s.incidents.find(i=>i.channelId==='shared').id,sharedId);
});
test('legacy shared low-balance delivery is migrated without duplicate notice',()=>{
 const q=quota('shared',sharedOrigin,40);let old=plan({},{quota:q,scope:'shared-key-fingerprint',bindings,now}).state;old.incidents[0].status='sent';const id=old.incidents[0].id;
 const s=run(old,[q,quota('deep',deepOrigin,49.91)]);assert.equal(s.incidents.length,1);assert.equal(s.incidents[0].id,id);assert.equal(s.incidents[0].status,'sent');assert.equal(s.incidents[0].channelId,'shared');
});
test('channel settings preserve default and enforce revisions and exact origins',t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'channel-settings-'));t.after(()=>fs.rmSync(home,{recursive:true,force:true}));fs.writeFileSync(path.join(home,'config.json'),JSON.stringify({thresholdCny:50}));
 let s=updateSettings(home,{channelOrigin:deepOrigin,thresholdCny:5,expectedRevision:0});assert.equal(s.thresholdCny,50);assert.equal(channelPolicy(s,deepOrigin).thresholdCny,5);assert.equal(channelPolicy(s,sharedOrigin).thresholdCny,50);
 assert.throws(()=>updateSettings(home,{channelOrigin:deepOrigin,thresholdCny:4,expectedRevision:0}));assert.throws(()=>updateSettings(home,{channelOrigin:deepOrigin+'/v1',thresholdCny:4,expectedRevision:1}));
 s=updateSettings(home,{thresholdCny:80,expectedRevision:1});assert.equal(channelPolicy(s,deepOrigin).thresholdCny,5);assert.equal(channelPolicy(s,sharedOrigin).thresholdCny,80);assert.equal(readSettings(home).channels[deepOrigin].thresholdCny,5);
});
test('dashboard alert save changes one policy without modifying profiles or credentials',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'channel-config-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));fs.mkdirSync(path.join(root,'treasury'));const write=(p,x)=>fs.writeFileSync(path.join(root,p),JSON.stringify(x));
 write('shared.json',{apiBaseUrl:sharedOrigin,apiKey:'fixture-primary'});write('config.json',{revision:1,sharedConfigFile:path.join(root,'shared.json'),employees:{writer:{profileId:'writer',connection:{mode:'custom',baseUrl:deepOrigin,secretRef:'official'}}}});write('config.secrets.json',{keys:{official:'fixture-official'}});write('treasury/config.json',{thresholdCny:50});
 const api={config:{get:async()=>({config:{agentProfiles:[{id:'writer',provider:'deepseek',name:'writer',model:'["paseo-deepseek","deepseek-flash"]'}],providers:{}}}),patch:async()=>assert.fail('alert must not patch profiles')}};
 const service=new TeamConfigService({root,getApi:()=>api});const before=await service.read(),secret=fs.readFileSync(path.join(root,'config.secrets.json'),'utf8');const saved=await service.save({kind:'channelAlert',revision:before.revision,channelOrigin:deepOrigin,thresholdCny:5,enabled:true});assert.equal(saved.config.alertSettings.channels[deepOrigin].thresholdCny,5);assert.equal(saved.config.alertSettings.thresholdCny,50);assert.notEqual(saved.config.revision,before.revision);assert.equal(fs.readFileSync(path.join(root,'config.secrets.json'),'utf8'),secret);
});
