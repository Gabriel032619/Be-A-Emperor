import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {TeamSource} from '../dashboard/source.mjs';
import {DEFAULTS,advance,gate,deliverAlert,makePrompt,humanControl,leadWaiting,leadCompleted,isSystemMessage} from './core.mjs';

const dir=path.dirname(fileURLToPath(import.meta.url)),root=path.dirname(dir);
const read=p=>{try{return JSON.parse(fs.readFileSync(p,'utf8'));}catch{return null;}};
const write=(p,obj)=>{const t=p+'.'+process.pid+'.tmp';fs.writeFileSync(t,JSON.stringify(obj,null,2),{mode:0o600});fs.renameSync(t,p);};
const config=read(path.join(dir,'config.json'));if(!config)throw Error('Watchdog config missing');
const stateFile=path.join(dir,'HEALTH.json'),lock=path.join(dir,'service.lock');
try{const fd=fs.openSync(lock,'wx',0o600);fs.writeFileSync(fd,String(process.pid));fs.closeSync(fd);}
catch(e){if(e.code!=='EEXIST')throw e;const pid=Number(fs.readFileSync(lock,'utf8'));let alive=false;try{process.kill(pid,0);alive=true;}catch{}if(alive)throw Error('Watchdog already running');fs.unlinkSync(lock);fs.writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});}
const saved=read(stateFile),states=saved?.runs??{},startedAt=Date.now();
for(const s of Object.values(states)){s.idleSince=null;s.idleMs=0;if(s.pendingDelivery?.status==='sending')s.pendingDelivery.status='unknown';}
fs.mkdirSync(path.join(dir,'controls'),{recursive:true,mode:0o700});
const controlFor=board=>{
 const file=path.join(dir,'controls',board.run_id+'.json'),value=read(file);
 if(fs.existsSync(file)&&(!value||value.runId!==board.run_id))return {status:'paused',reason:'监测控制文件不可读，等待核查',updatedAt:config.installedAt};
 return value??{status:'active',reason:'已授权的团队任务，开始监测全员空闲',updatedAt:config.installedAt,leadId:board.agents.lead.agentId,runId:board.run_id};
};
const eligible=b=>config.runs.includes(b.run_id)||(config.autoEnrollNewRuns&&Date.parse(b.createdAt)>=Date.parse(config.installedAt)&&!/(?:smoke|fixture|test)/i.test(b.run_id));
const human=new Map(),cancellations=new Map();
class WatchSource extends TeamSource {
 ingest(id,item,at,options){
  super.ingest(id,item,at,options);
  if(item.type==='user_message'&&!isSystemMessage(item.text)&&(!human.get(id)||Date.parse(at)>Date.parse(human.get(id).at)))human.set(id,{at,text:item.text});
 }
 live(id,event){
  if(event.type==='turn_canceled')cancellations.set(id,Date.now());
  super.live(id,event);
 }
}
const source=new WatchSource(root,{persistJournal:false,runFilter:eligible});
let closed=false,busy=false,lastTick=Date.now(),lastWrite=0;
function save(force=false){if(!force&&Date.now()-lastWrite<3000)return;lastWrite=Date.now();write(stateFile,{schemaVersion:1,pid:process.pid,startedAt:new Date(startedAt).toISOString(),at:new Date().toISOString(),connection:source.connection,config:{...DEFAULTS,...config.limits},runs:states});}
function inspect(run,board,now){
 let control=controlFor(board);const leadId=board.agents.lead.agentId,note=source.notes.get(leadId),h=human.get(leadId),s=states[run.id]??{};
 const humanAfter=h&&Date.parse(h.at)>Date.parse(control.updatedAt);
 if(humanAfter){const request=humanControl(h.text);if(request)control={...control,status:request,reason:request==='paused'?'用户在丞相会话中明确暂停':'用户明确继续团队任务'};else if(control.status==='waiting_user')control={...control,status:'active',reason:'用户已回复，由丞相判断后续授权和执行范围'};}
 const explicitAfter=Date.parse(control.updatedAt);
 const cancelAt=Math.max(s.canceledAt??0,...run.nodes.map(n=>cancellations.get(n.id)??0));s.canceledAt=cancelAt;
 if(cancelAt>Math.max(explicitAfter,humanAfter&&humanControl(h.text)==='active'?Date.parse(h.at):0))control={...control,status:'paused',reason:'检测到回合被取消；等待用户或丞相明确恢复'};
 if(control.status==='waiting_external'&&control.until&&Date.parse(control.until)<=now)control={...control,status:'active',reason:'外部等待期限已到，请核查依赖是否解除'};
 const noteCurrent=note?.finalReady&&(!h||Date.parse(note.finalAt)>Date.parse(h.at));
 if(noteCurrent&&leadCompleted(note.finalMessage))control={...control,status:'completed',reason:'丞相明确表示整个团队任务已经完成'};
 const input={run,control,connected:source.connection==='connected',ready:run.nodes.filter(n=>!['unassigned','archived'].includes(n.status)).every(n=>source.notes.has(n.id)&&!source.fetching.has(n.id)),waitingUser:noteCurrent&&leadWaiting(note.finalMessage)};
 // Explicit lifecycle changes can resume a deliberately paused/completed episode.
 if(s.controlUpdatedAt!==control.updatedAt){s.episode=null;s.alertCount=0;s.pendingDelivery=null;s.idleSince=null;}
 s.controlUpdatedAt=control.updatedAt;s.lifecycle=control.status;s.reason=control.reason;s.leadId=leadId;
 // After the lead has handled the notification, allow one later reminder, subject to cooldown.
 if(s.pendingDelivery?.status==='sent'&&note?.finalReady&&Date.parse(note.finalAt)>s.pendingDelivery.at&&run.nodes.find(n=>n.role==='lead')?.status==='idle')s.pendingDelivery=null;
 states[run.id]=s;return input;
}
async function tick(){
 if(closed||busy)return;busy=true;
 try{
  const now=Date.now();if(now-lastTick>30000||now<lastTick)for(const s of Object.values(states))s.idleSince=null;lastTick=now;
  const snapshot=source.snapshot();
  for(const run of snapshot.runs){
   const board=source.boards.get(run.id);if(!board||!eligible(board))continue;
   const input=inspect(run,board,now),result=advance(states[run.id],input,now,config.limits);
   states[run.id]={...result.state,checkedAt:new Date(now).toISOString(),reason:input.control.reason};
   if(!result.alert)continue;
   // Bounded preflight only when a signal is due. Status subscriptions handle routine monitoring.
   const page=await source.api.agents.list({filter:{includeArchived:true}});
   source.agents.clear();for(const {agent} of page.entries)source.observe(agent,true);
   const ids=run.nodes.filter(n=>!['unassigned','archived'].includes(n.status)).map(n=>n.id);
   await Promise.allSettled(ids.map(id=>source.fetchTail(id)));
   source.readLocal();
   const current=source.snapshot().runs.find(x=>x.id===run.id),freshInput=inspect(current,source.boards.get(run.id),Date.now());
   if(closed||gate(freshInput)!=='idle'){states[run.id].idleSince=null;states[run.id].mode=gate(freshInput);continue;}
   const prompt=makePrompt({run:current,alert:result.alert,control:freshInput.control,root}),s=states[run.id];
   s.lastSignal={messageId:result.alert.messageId,at:new Date().toISOString(),idleMs:result.alert.idleMs,from:current.nodes.find(n=>n.role==='sentinel')?.id??null,to:board.agents.lead.agentId,status:'sending'};
   const status=await deliverAlert({state:s,alert:result.alert,prompt,leadId:board.agents.lead.agentId,now:Date.now(),save:()=>save(true),send:(...args)=>source.api.agents.ref(args[0]).send(args[1],args[2])});
   s.lastSignal.status=status;save(true);
  }
  save();
 }catch{for(const s of Object.values(states)){s.idleSince=null;s.mode='unobserved';}save(true);console.error('watchdog observation unavailable; notification suppressed');}
 finally{busy=false;}
}
source.on('change',()=>void tick());source.start();
const timer=setInterval(()=>void tick(),10000);save(true);
async function close(){if(closed)return;closed=true;clearInterval(timer);await source.close();if(read(stateFile)?.pid===process.pid)write(stateFile,{...(read(stateFile)??{}),at:new Date().toISOString(),connection:'stopped'});try{if(fs.readFileSync(lock,'utf8')===String(process.pid))fs.unlinkSync(lock);}catch{}process.exit(0);}
process.on('SIGTERM',close);process.on('SIGINT',close);
console.log('team-watchdog: monitoring enabled');
