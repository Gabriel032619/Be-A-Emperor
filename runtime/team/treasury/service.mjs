import {sharedConnection,activeConnection} from '../configuration/failover.mjs';
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {fileURLToPath} from 'node:url';
import {connectToDaemon} from '__CLI_ROOT__/dist/utils/client.js';
import {createPaseoApi} from '__CLI_ROOT__/node_modules/@getpaseo/client/dist/index.js';
import {createQuotaReader} from '__PASEO_HOME__/teams/team/dashboard/quota.mjs';
import {extractReply} from '__PASEO_HOME__/teams/team/review/core.mjs';
import {plan,deliver,fresh,uuid,INTERVAL_MS,THRESHOLD} from './core.mjs';
import {readSettings,channelPolicy} from './settings.mjs';
import {planChannels} from './channels.mjs';
import {createChannelQuotaReader} from '../dashboard/channels.mjs';
import {UsageMonitor} from './usage/monitor.mjs';
const here=path.dirname(fileURLToPath(import.meta.url));
export const read=p=>{try{return JSON.parse(fs.readFileSync(p,'utf8'));}catch{return null;}};
export function write(p,data){fs.mkdirSync(path.dirname(p),{recursive:true,mode:0o700});const temp=p+'.'+process.pid+'.tmp';fs.writeFileSync(temp,JSON.stringify(data,null,2),{mode:0o600});fs.renameSync(temp,p);}
export class Treasury{
 constructor(c,api,home=here){this.c=c;this.api=api;this.home=home;this.root=path.dirname(home);this.closed=false;this.busy=false;this.agents=new Map();this.jobs=new Set();this.cancelReviews=new Set();this.config=read(path.join(home,'config.json'));if(!this.config)throw Error('treasury config missing');
  this.state=read(path.join(home,'state.json'))??{incidents:[]};this.settings=readSettings(home);this.quota=null;this.bindings=[];this.usage=new UsageMonitor({home,api,client:c});this.reader=createQuotaReader({configPath:path.join(this.root,'..','..','shared-api.json')});
  this.channelQuotas=[];this.reviewingAgents=new Set();this.balances=createChannelQuotaReader({root:this.root,client:()=>this.c,sharedReader:this.reader});
  for(const i of this.state.incidents){if(i.status==='sending')i.status='delivery_unknown';if(i.status==='reviewing'){i.status='pending';i.reviewAlreadyAttempted=true;}}
 }
 save(){write(path.join(this.home,'state.json'),this.state);this.health();}
 health(){write(path.join(this.home,'HEALTH.json'),{at:new Date().toISOString(),pid:process.pid,status:this.closed?'stopped':'running',connection:this.connected?'connected':'disconnected',intervalMs:INTERVAL_MS,thresholdCny:this.settings.thresholdCny,enabled:this.settings.enabled,settingsRevision:this.settings.revision,mode:this.state.mode??'starting',quota:this.quota,channels:this.channelQuotas.map(c=>({id:c.id,origin:c.origin,label:c.label,status:c.status,remaining:c.remaining,currency:c.currency,checkedAt:c.checkedAt,alert:channelPolicy(this.settings,c.origin),mode:this.state.channelStates?.[c.id]?.mode})),usage:this.usage.current,usageError:this.usageError??null,lastError:this.lastError??null,bindings:this.bindings.map(b=>({runId:b.runId,agentId:b.agentId,leadId:b.leadId})),alerts:this.state.incidents.slice(-10).map(i=>({id:i.id,channelOrigin:i.channelOrigin,threshold:i.threshold,runId:i.runId,agentId:i.agentId,leadId:i.leadId,status:i.status,remaining:i.quota.remaining,createdAt:i.createdAt,sentAt:i.sentAt??null,messageId:i.messageId??null}))});}
 async start(){
  this.connectionSub=this.c.subscribeConnectionStatus(s=>{this.connected=s.status==='connected';this.health();});
  this.directory=await this.api.agents.list({filter:{includeArchived:true},subscribe:{}});
  for(const {agent}of this.directory.entries)this.agents.set(agent.id,agent);
  this.directorySub=this.directory.subscription.subscribe({snapshot:({entries})=>{this.agents=new Map(entries.map(({agent})=>[agent.id,agent]));},update:m=>{if(m.payload?.kind==='upsert')this.agents.set(m.payload.agent.id,m.payload.agent);else if(m.payload?.kind==='remove')this.agents.delete(m.payload.agentId);}});
  this.settingsWatcher=fs.watch(this.home,(_event,file)=>{if(file!=='settings.json'||this.closed)return;clearTimeout(this.settingsTimer);this.settingsTimer=setTimeout(()=>void this.poll(),80);});
  this.connected=true;this.heartbeat=setInterval(()=>{this.health();void this.usage.flush(this.agents,this.connected).catch(()=>{this.usageError='usage_delivery_unavailable';});},10000);this.poller=setInterval(()=>void this.poll(),INTERVAL_MS);await this.poll();
 }
 async enroll(){
  const bindings=read(path.join(this.home,'bindings.json'))?.bindings??[];
  const config=JSON.parse(fs.readFileSync(path.join(this.root,'..','..','config.json'),'utf8'));
  const profile=config.daemon.agentProfiles.find(p=>p.id==='team-treasury');if(!profile)throw Error('profile_missing');
  const result=[];
  for(const d of fs.readdirSync(path.join(this.root,'runs'),{withFileTypes:true})){
   if(!d.isDirectory())continue;const board=read(path.join(this.root,'runs',d.name,'state.json'));
   if(!board?.agents?.lead?.agentId||!board.workspace)continue;
   if(!this.config.runs.includes(board.run_id)&&!(this.config.autoEnrollNewRuns&&Date.parse(board.createdAt)>=Date.parse(this.config.installedAt)&&!/(?:test|smoke|fixture)/i.test(board.run_id)))continue;
   const lead=this.agents.get(board.agents.lead.agentId);if(!lead||lead.archivedAt)continue;
   let binding=bindings.find(b=>b.runId===board.run_id);
   if(!binding){binding={runId:board.run_id,leadId:lead.id,workspaceId:board.workspace,cwd:board.project,agentId:uuid('team-treasury:'+board.run_id)};bindings.push(binding);write(path.join(this.home,'bindings.json'),{bindings});}
   if(binding.leadId!==lead.id||binding.cwd!==board.project||binding.workspaceId!==board.workspace)continue;
   let a=this.agents.get(binding.agentId);
   if(!a){const launch={provider:profile.provider+(profile.model?'/'+profile.model:'')};for(const key of ['modeId','thinkingOptionId','featureValues'])if(profile[key]!==undefined)launch[key]=profile[key];
    const ref=await this.api.workspaces.ref(binding.workspaceId).agents.create({agentId:binding.agentId,idempotencyKey:'team-treasury:'+binding.runId,parent:binding.leadId,title:profile.name,config:launch,labels:{'team.run':binding.runId,'team.role':'treasury','team.treasury':'true'}});a=ref.current();if(a)this.agents.set(a.id,a);
   }
   if(!a||a.archivedAt||a.cwd!==binding.cwd||a.workspaceId!==binding.workspaceId||a.labels?.['team.run']!==binding.runId||a.labels?.['team.role']!=='treasury'||a.labels?.['paseo.parent-agent-id']!==binding.leadId)continue;
   result.push(binding);
  }
  this.bindings=result;
 }
 async poll(){if(this.closed||this.busy)return;this.busy=true;
  try{
   this.settings=readSettings(this.home);this.quota=await this.reader.read();
   if(!this.connected){this.health();return;}
   await this.enroll();
   const shared=JSON.parse(fs.readFileSync(path.join(this.root,'..','..','shared-api.json'),'utf8'));
   const scope=crypto.createHash('sha256').update(shared.apiBaseUrl+'\n'+activeConnection(this.root,sharedConnection(shared)).apiKey).digest('hex');
   try{await this.usage.poll(this.bindings,this.agents,this.quota,scope,this.connected);this.usageError=null;}catch{this.usageError='usage_observation_unavailable';}
   this.settings=readSettings(this.home);
   this.channelQuotas=(await this.balances.read()).channels??[];
   this.state=planChannels(this.state,{channels:this.channelQuotas,settings:this.settings,bindings:this.bindings,sharedScope:scope,sharedOrigin:new URL(shared.apiBaseUrl).origin});this.lastError=null;this.save();
   for(const incident of this.state.incidents.filter(i=>i.status==='pending'&&!this.jobs.has(i.id))){this.jobs.add(incident.id);void this.process(incident).catch(()=>{this.lastError='alert_delivery_needs_inspection';this.health();}).finally(()=>this.jobs.delete(incident.id));}
  }catch{this.lastError='treasury_observation_unavailable';this.health();}finally{this.busy=false;}
 }
 async review(incident){
  const a=this.agents.get(incident.agentId);if(!a||a.status!=='idle'||a.pendingPermissions?.length||incident.reviewAlreadyAttempted||this.reviewingAgents.has(a.id))return null;
  this.reviewingAgents.add(a.id);
  incident.reviewAlreadyAttempted=true;incident.status='reviewing';this.save();
  const tag=`[团队·户部复核 incident=${incident.id}]`;
  const prompt=tag+` ${incident.channelOrigin} 真实低余额告警：剩余人民币 ${incident.quota.remaining.toFixed(2)}，阈值${incident.threshold}，查询于 ${incident.quota.checkedAt}。请用一句话复核并建议丞相告知用户；只输出简短结论，不调用工具。后台会转发，你无需自行发消息。`;
  let subscription,timer,settled=false;let finish;
  const ended=new Promise(resolve=>{finish=value=>{if(!settled){settled=true;clearTimeout(timer);resolve(value);}};timer=setTimeout(()=>finish(false),60000);});
  const cancel=()=>finish(false);this.cancelReviews.add(cancel);
  try{
   subscription=this.api.agents.ref(a.id).timeline.subscribe(({event})=>{if(['turn_completed','turn_failed','turn_canceled'].includes(event.type))finish(event.type==='turn_completed');});
   await Promise.race([subscription.ready,ended.then(ok=>{if(!ok)throw Error('review_timeout');})]);
   if(settled||this.closed)return null;
   await Promise.race([this.c.sendMessage(a.id,prompt,{messageId:uuid('treasury-review:'+incident.id),activeTurnBehavior:'steer'}),ended]);
   if(!await ended||this.closed)return null;
   const p=await this.c.fetchAgentTimeline(a.id,{direction:'tail',limit:60,projection:'projected',timeout:15000});const reply=extractReply(p.entries??[],tag);
   return reply.state==='reply'?reply.text:null;
  }catch{return null;}finally{clearTimeout(timer);subscription?.();this.cancelReviews.delete(cancel);this.reviewingAgents.delete(a.id);}
 }
 async process(incident){
  const current=()=>this.state.channelStates?.[incident.channelId];
  const validPolicy=()=>{this.settings=readSettings(this.home);const p=channelPolicy(this.settings,incident.channelOrigin);return p.enabled&&p.thresholdCny===incident.threshold;};
  if(!current()||incident.scope!==current().scope||incident.episode!==current().episode||!validPolicy()){incident.status='superseded';this.save();return;}
  const report=await this.review(incident);if(this.closed)return;
  if(!validPolicy()){incident.status='superseded';this.save();return;}
  const balances=await this.balances.read({force:true}),q=balances.channels?.find(c=>c.id===incident.channelId);this.channelQuotas=balances.channels??[];
  if(!q){incident.status=balances.status==='ok'?'superseded':'pending';this.save();return;}
  if(!validPolicy()){incident.status='superseded';this.save();return;}
  if(!fresh(q)||Date.now()-Date.parse(q.checkedAt)>150000){incident.status='pending';this.save();return;}
  if(q.unlimited||q.remaining>=incident.threshold){incident.status='recovered';if(current())current().episode=null;this.save();return;}
  if(!current()||incident.scope!==current().scope||incident.episode!==current().episode){incident.status='superseded';this.save();return;}
  const lead=this.agents.get(incident.leadId);if(!this.connected||!lead||lead.archivedAt){incident.status='pending';this.save();return;}
  incident.quota=q;incident.reportAvailable=!!report;
  await deliver(incident,{quota:q,report,save:async()=>this.save(),send:(...args)=>this.c.sendMessage(...args)});
 }
 async close(){this.closed=true;this.usage.closed=true;this.settingsWatcher?.close();clearTimeout(this.settingsTimer);clearInterval(this.poller);clearInterval(this.heartbeat);for(const cancel of this.cancelReviews)cancel();this.connectionSub?.();this.directorySub?.();await this.directory?.subscription.release();await this.api.dispose?.();await this.c.close();this.health();}
}
if(process.argv.includes('--run')){
 fs.mkdirSync(here,{recursive:true,mode:0o700});const lock=path.join(here,'service.lock');
 try{fs.writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});}catch{let live=false;try{process.kill(Number(fs.readFileSync(lock,'utf8')),0);live=true;}catch{}if(live)process.exit(0);fs.unlinkSync(lock);fs.writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});}
 const c=await connectToDaemon({target:{kind:'instance',home:'__PASEO_HOME__'}}),service=new Treasury(c,createPaseoApi(c));
 const close=async()=>{if(service.closed)return;await service.close();try{fs.unlinkSync(lock);}catch{}process.exit(0);};process.on('SIGTERM',close);process.on('SIGINT',close);await service.start();console.log('treasury_monitor_ready');
}
