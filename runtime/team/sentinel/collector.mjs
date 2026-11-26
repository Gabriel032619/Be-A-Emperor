import fs from 'node:fs';
import path from 'node:path';
import {connectToDaemon} from '__CLI_ROOT__/dist/utils/client.js';
import {createPaseoApi} from '__CLI_ROOT__/node_modules/@getpaseo/client/dist/index.js';
import {scoped,projectAgent,projectItem,projectState,findings} from './core.mjs';
const root=path.dirname(new URL(import.meta.url).pathname);
export class Observer {
 constructor(binding){this.b=binding;this.rows=new Map();this.timelines=new Map();this.known=new Set([binding.leadId]);this.state={};this.startedAt=new Date().toISOString();this.connected=false;this.removers=[];this.closed=false;this.ready=this.start();this.ready.catch(()=>{this.connected=false;this.stateError='实时观察连接失败';});}
 readState(){try{const s=JSON.parse(fs.readFileSync(this.b.stateFile,'utf8'));if(s.run_id!==this.b.runId)throw Error('scope');this.state=projectState(s);for(const a of Object.values(s.agents??{}))this.known.add(a.agentId);this.stateError=null;}catch{this.stateError='任务板暂不可读';}}
 async start(){
  this.readState();this.c=await connectToDaemon({target:{kind:'instance',home:'__PASEO_HOME__'}});this.api=createPaseoApi(this.c);
  this.removers.push(this.c.subscribeConnectionStatus(s=>{this.connected=s.status==='connected';this.scheduleSave();}));
  const directory=await this.api.agents.list({filter:{includeArchived:false},subscribe:{}});this.directory=directory;
  const accept=entries=>{for(const {agent} of entries) if(scoped(agent,this.b,this.known))this.known.add(agent.id);for(const {agent} of entries)this.accept(agent);};
  accept(directory.entries);
  this.removers.push(directory.subscription.subscribe({snapshot:({entries})=>accept(entries),update:m=>{
   const u=m.payload;if(u?.kind==='upsert')this.accept(u.agent);else if(u?.kind==='remove'&&this.rows.has(u.agentId)){this.rows.get(u.agentId).directoryRemoved=true;this.scheduleSave();}
  }}));
  this.watcher=fs.watch(path.dirname(this.b.stateFile),(_e,name)=>{if(String(name)==='state.json'){this.readState();this.scheduleSave();}});
  await Promise.allSettled([...this.timelines.values()].map(x=>x.ready));this.save();
 }
 accept(a){
  if(!scoped(a,this.b,this.known))return;
  this.known.add(a.id);const old=this.rows.get(a.id)??{};this.rows.set(a.id,{...old,...projectAgent(a),lastStatusObservedAt:new Date().toISOString()});
  if(!this.timelines.has(a.id)){
   const handle=this.api.agents.ref(a.id);
   const unsub=handle.timeline.subscribe(({event})=>{
    const row=this.rows.get(a.id);if(!row)return;
    if(event.type==='error'){row.historyError='实时订阅暂不可用';this.scheduleSave();return;}
    if(event.type==='subscription_restored'||event.type==='replacement'){void this.history(a.id);return;}
    if(event.type==='timeline'){
      row.lastActivityObservedAt=new Date().toISOString();
      const item=projectItem(event.item);
      if(item?.type==='tool_call'){row.lastToolObservedAt=new Date().toISOString();row.lastTool=item;}
      // Refresh the bounded committed history at turn end, rather than saving token deltas.
    }
    if(['turn_completed','turn_failed','turn_canceled'].includes(event.type)){row.lastTurnOutcome=event.type;void this.history(a.id);}
    this.scheduleSave();
   });
   const ready=unsub.ready.then(()=>this.history(a.id)).catch(()=>{this.rows.get(a.id).historyError='初始订阅失败';});
   this.timelines.set(a.id,{unsub,ready});
  }
  this.scheduleSave();
 }
 async history(id){
  try{const p=await this.c.fetchAgentTimeline(id,{direction:'tail',limit:15,projection:'projected',timeout:5000});
   const row=this.rows.get(id);if(!row)return;row.recentHistory=p.entries.map(e=>projectItem(e.item)).filter(Boolean).slice(-10);
   row.historyAsOf=new Date().toISOString();row.historyError=null;
   const last=row.recentHistory.filter(x=>x.type==='tool_call').at(-1);if(last)row.lastTool=last;
   this.scheduleSave();
  }catch{const row=this.rows.get(id);if(row)row.historyError='近期日志读取失败；仅使用已观察到的状态';}
 }
 snapshot(){const agents=[...this.rows.values()];return {observedAt:new Date().toISOString(),monitorStartedAt:this.startedAt,connected:this.connected,
  project:this.b.cwd,runId:this.b.runId,readOnly:true,source:'Paseo 状态与时间线订阅 + 团队任务板；未读取或修改业务文件',
  watchdog:(()=>{try{const h=JSON.parse(fs.readFileSync(path.join(root,'..','watchdog','HEALTH.json'),'utf8'));return {at:h.at,connection:h.connection,...h.runs?.[this.b.runId]};}catch{return {available:false};}})(),stateError:this.stateError,board:this.state,agents,alerts:findings(agents,this.state)};}
 scheduleSave(){if(this.closed||this.timer)return;this.timer=setTimeout(()=>{this.timer=null;this.save();},300);this.timer.unref?.();}
 save(){if(this.closed)return;try{const dir=path.join(root,'snapshots');fs.mkdirSync(dir,{recursive:true,mode:0o700});const p=path.join(dir,this.b.runId+'.json'),tmp=p+'.'+process.pid+'.tmp';fs.writeFileSync(tmp,JSON.stringify(this.snapshot(),null,2),{mode:0o600});fs.renameSync(tmp,p);}catch{}}
 async refresh(){await this.ready;this.readState();
  const result=await this.api.agents.list({filter:{includeArchived:false}});for(const {agent} of result.entries)this.accept(agent);
  await Promise.allSettled([...this.rows.keys()].map(id=>this.history(id)));this.save();return this.snapshot();}
 async close(){this.closed=true;clearTimeout(this.timer);this.watcher?.close();for(const fn of this.removers)fn?.();for(const t of this.timelines.values())t.unsub();await this.directory?.subscription.release();await this.c?.close();}
}
