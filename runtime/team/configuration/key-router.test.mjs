import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {atomic,read,connectionFor} from './core.mjs';
import {createKeyRouter,routeToken,launchConnection,ensureRouter} from './key-router.mjs';
import {quotaExhausted,keyStatus,sharedConnection,resetPrimary,markExhausted} from './failover.mjs';
import {TeamConfigService} from './service.mjs';
import {createQuotaReader} from '../dashboard/quota.mjs';
import {createChannelQuotaReader} from '../dashboard/channels.mjs';

function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'team-key-router-')),sharedFile=path.join(root,'shared.json');
 const shared={apiBaseUrl:'https://gateway.example.invalid/v1',apiKey:'primary-fixture',backupApiKey:'backup-fixture',backupEnabled:true};
 const config={revision:1,sharedConfigFile:sharedFile,employees:{writer:{profileId:'team-writer',connection:{mode:'shared'},launch:{provider:'team-worker-deepseek',model:'writer-model'}}}};
 atomic(sharedFile,shared);atomic(path.join(root,'config.json'),config);atomic(path.join(root,'config.secrets.json'),{keys:{}});atomic(path.join(root,'role-names.json'),{roles:{writer:{name:'翰林院'}}});
 t.after(()=>{try{process.kill(read(path.join(root,'configuration/key-router/runtime.json')).pid,'SIGTERM');}catch{}fs.rmSync(root,{recursive:true,force:true});});return {root,shared,sharedFile,config,connection:sharedConnection(shared)};
}
async function router(t,fetchImpl){
 const f=fixture(t),server=createKeyRouter({root:f.root,key:'local-secret',fetchImpl});server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>new Promise(r=>{server.close(r);server.closeAllConnections();}));
 const origin=`http://127.0.0.1:${server.address().port}`,url=origin+'/relay/shared/v1/chat/completions';
 const call=(extra={})=>fetch(url,{method:'POST',headers:{authorization:'Bearer '+routeToken('local-secret','shared'),'content-type':'application/json'},body:JSON.stringify({model:'fixture-model',messages:[{role:'user',content:'test'}]}),...extra});
 return {...f,server,origin,url,call};
}
const denied=(message='insufficient_quota',status=429)=>Response.json({error:{code:message,message}},{status});

test('quota classification excludes rate, context, auth, channel and server failures',()=>{
 for(const [s,e]of [[429,{code:'insufficient_quota'}],[402,{message:'Your credit balance is too low'}],[403,{message:'用户额度不足'}]])assert.equal(quotaExhausted(s,{error:e}),true);
 for(const [s,e]of [[429,{message:'Rate limit exceeded: quota per minute'}],[400,{message:'context length exceeded'}],[401,{message:'invalid API key'}],[502,{code:'insufficient_quota'}],[503,{message:'无可用渠道'}],[200,{code:'insufficient_quota'}]])assert.equal(quotaExhausted(s,{error:e}),false);
});
test('quota rejection retries identical request once; backup remains selected and reset restores primary',async t=>{
 const calls=[];const f=await router(t,async(url,options)=>{calls.push({url:String(url),...options});return options.headers.authorization==='Bearer primary-fixture'?denied():Response.json({result:'ok'});});
 assert.deepEqual(await(await f.call()).json(),{result:'ok'});assert.equal(calls.length,2);assert.equal(calls[0].body.toString(),calls[1].body.toString());assert.equal(calls[1].headers.authorization,'Bearer backup-fixture');assert.equal(calls[0].url,'https://gateway.example.invalid/v1/chat/completions');
 assert.equal(keyStatus(f.root,f.connection).activeKey,'backup');await f.call();assert.equal(calls.length,3);assert.equal(calls[2].headers.authorization,'Bearer backup-fixture');
 resetPrimary(f.root,f.connection);await f.call();assert.equal(calls.length,5);
 assert.doesNotMatch(JSON.stringify(keyStatus(f.root,f.connection)),/fixture|local-secret/);
});
test('both keys exhausted stop after two attempts, no loop and no upstream secret echo',async t=>{
 let calls=0;const f=await router(t,async()=>{calls++;return denied('insufficient_quota');});
 const response=await f.call();assert.equal(response.status,429);assert.equal((await response.json()).error.type,'backup_quota_exhausted');assert.equal(calls,2);assert.equal(keyStatus(f.root,f.connection).backupExhausted,true);
 await f.call();assert.equal(calls,3);
});
test('disabled or missing backup makes only one request',async t=>{
 let calls=0;const f=await router(t,async()=>{calls++;return denied();});
 atomic(f.sharedFile,{...f.shared,backupEnabled:false});await f.call();assert.equal(calls,1);
 atomic(f.sharedFile,{...f.shared,backupApiKey:null});await f.call();assert.equal(calls,2);
});
test('ordinary errors and network failure never replay or switch keys',async t=>{
 let calls=0,kind='rate_limit_error';const f=await router(t,async()=>{calls++;if(kind==='network')throw Error('primary-fixture private detail');return denied(kind,kind==='invalid_api_key'?401:kind==='server'?502:429);});
 for(const next of ['rate_limit_error','invalid_api_key','server','network']){kind=next;const text=await(await f.call()).text();assert.doesNotMatch(text,/primary-fixture|private detail/);}
 assert.equal(calls,4);assert.equal(keyStatus(f.root,f.connection).activeKey,'primary');
});
test('streams immediately and never retries after a stream is interrupted',async t=>{
 let calls=0,controller;const f=await router(t,async()=>{calls++;return new Response(new ReadableStream({start(c){controller=c;c.enqueue(new TextEncoder().encode('data: first\n\n'));}}),{headers:{'content-type':'text/event-stream'}});});
 const response=await f.call(),reader=response.body.getReader();assert.equal(new TextDecoder().decode((await reader.read()).value),'data: first\n\n');
 controller.error(Error('stream disconnected'));await assert.rejects(reader.read());assert.equal(calls,1);assert.equal(keyStatus(f.root,f.connection).activeKey,'primary');
});
test('Claude and Gemini auth are replaced; local token, cookies and redirects never reach upstream',async t=>{
 const calls=[];const f=await router(t,async(url,options)=>{calls.push({url:String(url),...options});return Response.json({ok:true});});const token=routeToken('local-secret','shared');
 await f.call({headers:{'x-api-key':token,'anthropic-version':'2023-06-01',cookie:'private-cookie'}});
 await fetch(f.origin+'/relay/shared/v1beta/models/fixture:generateContent?key='+token,{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
 assert.equal(calls[0].headers['x-api-key'],'primary-fixture');assert.equal(calls[0].headers['anthropic-version'],'2023-06-01');assert.equal(calls[0].headers.cookie,undefined);assert.equal(calls[0].redirect,'error');
 assert.match(calls[1].url,/key=primary-fixture/);assert.equal(calls[1].headers.authorization,undefined);assert.equal(calls[0].headers.authorization,undefined);assert.doesNotMatch(JSON.stringify(calls),new RegExp(token));
 assert.equal((await f.call({headers:{authorization:'Bearer '+token,Origin:'https://evil.invalid'}})).status,403);
 assert.equal((await f.call({headers:{authorization:'Bearer bad'}})).status,401);assert.equal(calls.length,2);
});
test('concurrent exhausted requests converge on backup and rotated keys reset selection',async t=>{
 let calls=0;const f=await router(t,async(url,o)=>{calls++;return o.headers.authorization==='Bearer primary-fixture'?denied():Response.json({ok:true});});
 const rows=await Promise.all(Array.from({length:6},()=>f.call()));assert(rows.every(r=>r.ok));assert(calls<=12);assert.equal(keyStatus(f.root,f.connection).activeKey,'backup');
 atomic(f.sharedFile,{...f.shared,apiKey:'rotated-fixture'});await f.call();assert.equal(keyStatus(f.root,sharedConnection({...f.shared,apiKey:'rotated-fixture'})).activeKey,'primary');
});
test('employee custom backup stays independent from shared backup',t=>{
 const f=fixture(t);f.config.employees.writer.connection={mode:'custom',baseUrl:'https://other.example.invalid/v1',secretRef:'p',backupSecretRef:'b',backupEnabled:true};
 const c=connectionFor(f.config,{keys:{p:'employee-primary',b:'employee-backup'}},f.shared,'writer');markExhausted(f.root,c,'primary');assert.equal(keyStatus(f.root,c).activeKey,'backup');assert.equal(keyStatus(f.root,f.connection).activeKey,'primary');
});
test('config persists backup securely, blank keeps it, remove deletes it, account stays account',async t=>{
 const f=fixture(t);let profiles=[{id:'team-writer',name:'翰林院',provider:'team-worker-deepseek',model:'["paseo-deepseek","writer-model"]'}];
 const api={config:{get:async()=>({config:{agentProfiles:profiles,providers:{}}}),patch:async p=>{profiles=p.agentProfiles;}}};
 const service=new TeamConfigService({root:f.root,getApi:()=>api,kimiFile:path.join(f.root,'nonexistent-kimi')});
 const save=async input=>service.save({revision:(await service.read()).revision,...input});
 await save({kind:'shared',baseUrl:f.shared.apiBaseUrl,backup:{action:'replace',enabled:true,apiKey:'new-backup-fixture'}});
 await save({kind:'shared',baseUrl:f.shared.apiBaseUrl,backup:{action:'keep',enabled:true}});
 assert.equal(read(f.sharedFile).backupApiKey,'new-backup-fixture');assert.doesNotMatch(JSON.stringify(await service.read()),/new-backup-fixture|primary-fixture/);
 await assert.rejects(save({kind:'shared',baseUrl:f.shared.apiBaseUrl,backup:{action:'replace',enabled:true,apiKey:'primary-fixture'}}),/不同/);
 const employee={kind:'employee',role:'writer',provider:'team-worker-deepseek',model:'writer-model',connection:{mode:'custom',baseUrl:'https://other.example.invalid/v1',apiKey:'custom-primary',backup:{action:'replace',enabled:true,apiKey:'custom-backup'}}};
 await save(employee);const c=read(path.join(f.root,'config.json')).employees.writer.connection;assert(!JSON.stringify(c).includes('custom-backup'));assert.equal(read(path.join(f.root,'config.secrets.json')).keys[c.backupSecretRef],'custom-backup');
 employee.connection={mode:'custom',baseUrl:employee.connection.baseUrl,keySource:'keep',backup:{action:'keep',enabled:true}};await save(employee);assert.equal((await service.read()).employees[0].connection.backupKeyConfigured,true);
 await save({kind:'shared',baseUrl:f.shared.apiBaseUrl,backup:{action:'remove',enabled:false}});assert.equal(read(f.sharedFile).backupApiKey,undefined);
 await save({...employee,provider:'team-worker-codex',model:'account-model',connection:{mode:'account'}});assert.deepEqual(read(path.join(f.root,'config.json')).employees.writer.connection,{mode:'account'});
 assert.equal(fs.statSync(f.sharedFile).mode&0o777,0o600);
});
test('quota monitor and channel display follow selected key and invalidate old balance cache',async t=>{
 const f=fixture(t),calls=[];const payload={quota_per_unit:1,currency:{type:'CNY',usd_rate:1},member:{remain_quota:10,unlimited_quota:false}};
 const reader=createQuotaReader({root:f.root,configPath:f.sharedFile,managerUrl:'https://gateway.example.invalid/quota_manager/',fetchImpl:async(url,o)=>{calls.push(o.headers.Authorization);return Response.json(payload);}});
 await reader.read();markExhausted(f.root,f.connection,'primary');await reader.read();assert.deepEqual(calls,['Bearer primary-fixture','Bearer backup-fixture']);
 const channels=createChannelQuotaReader({root:f.root,sharedReader:reader});const result=await channels.read();assert.equal(result.channels[0].keySlot,'backup');assert.equal(result.channels[0].employees[0].name,'翰林院');assert.doesNotMatch(JSON.stringify(result),/backup-fixture|primary-fixture/);
});
test('router launches without a model call, reuses stable port, survives client reconnect',async t=>{
 const f=fixture(t);let runtime; t.after(()=>{if(runtime)try{process.kill(runtime.pid,'SIGTERM');}catch{}});
 const c=await launchConnection(f.root,'shared',f.connection);runtime=await ensureRouter(f.root);assert.match(c.baseUrl,new RegExp('^http://127.0.0.1:'+runtime.port+'/relay/shared/v1$'));assert.notEqual(c.apiKey,f.shared.apiKey);
 const again=await ensureRouter(f.root);assert.equal(again.pid,runtime.pid);assert.equal(again.port,runtime.port);
});

test('Kimi shared backup creates a relay model entry while preserving original connection and vision capability',async t=>{
 const f=fixture(t),kimiFile=path.join(f.root,'kimi.toml');
 const original='[providers.proxy]\ntype = "openai"\nbase_url = "https://gateway.example.invalid/v1"\napi_key = "original-kimi-fixture"\n\n[models."proxy/vision-model"]\nprovider = "proxy"\nmodel = "vision-model"\nmax_context_size = 131072\ncapabilities = ["tool_use", "image_in"]\n';fs.writeFileSync(kimiFile,original);
 let profiles=[{id:'team-writer',name:'Kimi fixture',provider:'team-worker-kimi',model:'proxy/vision-model'}];
 const api={config:{get:async()=>({config:{agentProfiles:profiles,providers:{}}}),patch:async p=>{profiles=p.agentProfiles;}}};
 const service=new TeamConfigService({root:f.root,getApi:()=>api,kimiFile});
 t.after(()=>{try{process.kill(read(path.join(f.root,'configuration/key-router/runtime.json')).pid,'SIGTERM');}catch{}});
 await service.save({revision:(await service.read()).revision,kind:'shared',baseUrl:f.shared.apiBaseUrl,backup:{action:'keep',enabled:true}});
 const text=fs.readFileSync(kimiFile,'utf8');assert(text.startsWith(original));assert.match(profiles[0].model,/^paseo-team-writer-[a-f0-9]+\/vision-model$/);assert.match(text.slice(original.length),/http:\/\/127.0.0.1:\d+\/relay\/shared\/v1/);assert.match(text.slice(original.length),/image_in/);assert.doesNotMatch(text.slice(original.length),/primary-fixture|backup-fixture/);
});
