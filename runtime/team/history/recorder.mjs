import {ensureServices,eligibleRuns} from '../services/enroll.mjs';
import {syncLibrary} from './library.mjs';
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {connectToDaemon} from '__CLI_ROOT__/dist/utils/client.js';
import {createPaseoApi} from '__CLI_ROOT__/node_modules/@getpaseo/client/dist/index.js';
import {Archive,atomic,hash,canonical,agentView,inScope,writeHandoff,now} from './archive.mjs';
const root=path.dirname(fileURLToPath(import.meta.url));
export class Recorder {
 constructor(binding){this.b=binding;this.store=new Archive(path.join(root,'archives',binding.runId));this.known=new Set([binding.leadId]);this.rows=new Map();this.subs=new Map();this.jobs=new Map();this.removers=[];this.closed=false;this.lastBackup=0;this.started=now();this.connection='connecting';this.fetchActive=0;this.fetchQueue=[];}
 async fetch(id,options){if(this.fetchActive>=2)await new Promise(r=>this.fetchQueue.push(r));this.fetchActive++;try{return await this.c.fetchAgentTimeline(id,{...options,projection:'canonical',limit:100,timeout:15000});}finally{this.fetchActive--;this.fetchQueue.shift()?.();}}
 note(kind,data){this.store.append(kind,null,data);this.scheduleCheckpoint();}
 files(){
  const r=path.dirname(this.b.stateFile);let board;
  try{board=JSON.parse(fs.readFileSync(this.b.stateFile,'utf8'));if(board.run_id!==this.b.runId)throw Error('scope');this.store.append('board',null,board);for(const x of Object.values(board.agents??{}))this.known.add(x.agentId);}catch{this.note('coverage_warning',{kind:'board_unavailable'});}
  const walk=(dir,depth=0)=>{if(depth>3)return;for(const e of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isSymbolicLink())continue;if(e.isDirectory()){if(['prompts','task-cards','launches'].includes(e.name))walk(p,depth+1);continue;}if(!/\.(txt|json|md)$/.test(e.name))continue;try{const st=fs.statSync(p);if(st.size>16*1024*1024){this.note('coverage_warning',{kind:'file_too_large',path:p});continue;}const text=fs.readFileSync(p,'utf8');const rel=path.relative(r,p);const id=this.store.append(rel==='goal.txt'?'goal':'file_version',null,{path:p,relativePath:rel,content:text,sha256:hash(text)});if(rel==='goal.txt')this.store.meta('goalRef',id);}catch{this.note('coverage_warning',{kind:'file_read_failed',path:p});}}};
  try{walk(r);}catch{this.note('coverage_warning',{kind:'run_files_unavailable'});}
  const roles='__PASEO_HOME__/teams/team/roles',refs={};for(const n of fs.readdirSync(roles).filter(x=>x.endsWith('.txt'))){const p=path.join(roles,n);refs[n]=this.store.append('role_version',null,{path:p,content:fs.readFileSync(p,'utf8')});}this.store.meta('roleRefs',refs);
  const reportRoot=path.join(root,'reports');fs.mkdirSync(reportRoot,{recursive:true,mode:0o700});for(const n of fs.readdirSync(reportRoot).filter(n=>n.endsWith('.json'))){try{const report=JSON.parse(fs.readFileSync(path.join(reportRoot,n),'utf8'));if(report.runId===this.b.runId)this.store.append('model_report',null,report);}catch{}}
  const team='__PASEO_HOME__/teams/team/team.txt';this.store.append('protocol_version',null,{path:team,content:fs.readFileSync(team,'utf8')});this.scheduleCheckpoint();
 }
 async start(){
  this.files();this.c=await connectToDaemon({target:{kind:'instance',home:'__PASEO_HOME__'}});this.api=createPaseoApi(this.c);
  this.removers.push(this.c.subscribeConnectionStatus(s=>{this.connection=s.status;this.note('connection',{status:s.status,at:now()});this.health();}));
  const d=await this.api.agents.list({filter:{includeArchived:true},subscribe:{}});this.directory=d;
  const accept=entries=>{for(const {agent:a}of entries)if(inScope(a,this.b,this.known))this.known.add(a.id);for(const {agent:a}of entries)this.accept(a);};accept(d.entries);
  this.removers.push(d.subscription.subscribe({snapshot:({entries})=>accept(entries),update:m=>{const u=m.payload;if(u?.kind==='upsert')this.accept(u.agent);else if(u?.kind==='remove'&&this.known.has(u.agentId))this.note('directory_removed',{agentId:u.agentId});}}));
  const watch=(dir)=>fs.watch(dir,{recursive:true},()=>{if(!this.fileTimer)this.fileTimer=setTimeout(()=>{this.fileTimer=null;this.files();},350);});
  this.watchers=[watch(path.dirname(this.b.stateFile)),watch('__PASEO_HOME__/teams/team/roles'),watch(path.join(root,'reports'))];
  this.healthTimer=setInterval(()=>this.health(),10000);this.healthTimer.unref();
  await Promise.allSettled([...this.jobs.values()]);await this.checkpoint(true);this.health();console.log(JSON.stringify({event:'history_ready',runId:this.b.runId,agents:this.rows.size,records:this.store.count()}));
 }
 accept(a){if(!inScope(a,this.b,this.known))return;this.known.add(a.id);const view=agentView(a);this.rows.set(a.id,view);this.store.append('agent_state',a.id,view,{sourceAt:a.updatedAt??null});this.store.meta('agents',[...this.rows.values()]);this.scheduleCheckpoint();
  if(!this.subs.has(a.id)){
   const sub=this.api.agents.ref(a.id).timeline.subscribe(({event})=>{
    if(this.closed)return;
    this.store.append('live_event',a.id,event,{sourceAt:event.timestamp??null});
    if(event.type==='subscription_restored'||event.type==='replacement'){void this.sync(a.id,true);}
    else if(event.type==='error'){this.note('coverage_warning',{agentId:a.id,kind:'subscription_error'});}
    else if(['turn_started','turn_completed','turn_failed','turn_canceled'].includes(event.type)||(event.type==='timeline'&&event.item?.type==='user_message')){void this.sync(a.id);}
    this.scheduleCheckpoint();
   });this.subs.set(a.id,sub);
   const job=sub.ready.then(()=>this.sync(a.id,true)).catch(()=>this.note('coverage_warning',{agentId:a.id,kind:'subscription_setup_failed'}));this.jobs.set('init:'+a.id,job);
  }
 }
 async sync(id,full=false){
  const oldJob=this.jobs.get(id);if(oldJob){this.resync??=new Set();this.resync.add(id);return oldJob;}
  const job=(async()=>{
   let cursor=this.store.meta('cursor:'+id);let first;
   try{first=await this.fetch(id,cursor&&!full?{direction:'after',cursor}:{direction:'tail'});if(first.error)throw Error('timeline');
    const backfill=full||!cursor||first.reset||first.gap||first.staleCursor;
    if(first.reset||first.gap||first.staleCursor)this.note('coverage_warning',{agentId:id,kind:'timeline_reset_or_gap',oldCursor:cursor,epoch:first.epoch,gap:first.gap});
    const epoch=first.epoch;let page=first;let seen=0,oldest=first.startCursor?.seq??null;const newest=first.endCursor;let previous='';
    while(true){
     if(page.epoch!==epoch)throw Error('epoch changed during backfill');
     for(const e of page.entries){const recordId=this.store.append('timeline',id,{epoch:page.epoch,projection:page.projection,...e},{sourceAt:e.timestamp,key:`timeline:${id}:${page.epoch}:${e.seqStart}:${e.seqEnd}:${hash(canonical(e))}`});
      if(['user_message','assistant_message'].includes(e.item.type)){const key=e.item.type==='user_message'?'recentUsers':'recentReports';const refs=this.store.meta(key)??{};const last=refs[id]?this.store.read(refs[id]):null;if(!last||last.data.epoch!==page.epoch||last.data.seqEnd<e.seqEnd){refs[id]=recordId;this.store.meta(key,refs);}}
     }
     seen+=page.entries.length;
     const more=backfill?page.hasOlder:page.hasNewer;const next=backfill?page.startCursor:page.endCursor;
     if(!more||!next)break;const signature=canonical(next);if(signature===previous)throw Error('cursor did not advance');previous=signature;
     page=await this.fetch(id,{direction:backfill?'before':'after',cursor:next});if(page.error||page.reset)throw Error('history window changed');if(backfill)oldest=page.startCursor?.seq??oldest;
    }
    const finalCursor=backfill?newest:page.endCursor??newest??cursor;if(finalCursor)this.store.meta('cursor:'+id,finalCursor);
    const heads=this.store.meta('heads')??{};heads[id]={epoch,cursor:finalCursor};this.store.meta('heads',heads);
    const coverage=this.store.meta('coverage')??{};coverage[id]={status:'available_history_backfilled',at:now(),epoch,sourceWindow:first.window,oldestFetchedSeq:backfill?oldest:coverage[id]?.oldestFetchedSeq??oldest,latestCursor:finalCursor,projection:first.projection,nativeHistoryCompleteness:'not_asserted',lastFetchedEntries:seen};this.store.meta('coverage',coverage);
   }catch(e){const coverage=this.store.meta('coverage')??{};coverage[id]={...(coverage[id]??{}),status:'incomplete',lastErrorAt:now(),reason:'timeline_fetch_or_window_error'};this.store.meta('coverage',coverage);this.note('coverage_warning',{agentId:id,kind:'backfill_incomplete'});}
   this.scheduleCheckpoint();
  })().finally(()=>{this.jobs.delete(id);if(this.resync?.delete(id)&&!this.closed)void this.sync(id,true);});this.jobs.set(id,job);return job;
 }
 scheduleCheckpoint(){if(this.closed||this.checkpointTimer)return;this.checkpointTimer=setTimeout(()=>{this.checkpointTimer=null;void this.checkpoint().catch(()=>this.health('checkpoint_error'));},2000);this.checkpointTimer.unref();}
 async checkpoint(forceBackup=false){if(this.closed)return;const m=writeHandoff(this.store,this.b);try{this.library=syncLibrary(this.store);this.libraryError=null;}catch{this.libraryError='library_index_unavailable';}if(!this.backingUp&&(forceBackup||Date.now()-this.lastBackup>60000)){this.backingUp=true;try{await this.store.backup();this.lastBackup=Date.now();}finally{this.backingUp=false;}}this.health();return m;}
 health(error=null){if(this.closed)return;const value={at:now(),pid:process.pid,startedAt:this.started,connection:this.connection,runId:this.b.runId,records:this.store.count(),agents:this.rows.size,error,library:this.library??null,libraryError:this.libraryError??null};this.store.meta('health',value);atomic(path.join(this.store.root,'HEALTH.json'),JSON.stringify(value,null,2)+'\n');}
 async close(){this.closed=true;clearInterval(this.healthTimer);clearTimeout(this.fileTimer);clearTimeout(this.checkpointTimer);for(const w of this.watchers??[])w.close();for(const fn of this.removers)fn?.();for(const s of this.subs.values())s();await this.directory?.subscription.release();await this.c?.close();await Promise.allSettled([...this.jobs.values()]);this.store.meta('health',{at:now(),pid:process.pid,connection:'closed'});this.store.close();}
}
if(process.argv.includes('--run')){
 const lock=path.join(root,'recorder.lock');fs.mkdirSync(root,{recursive:true});
 try{const fd=fs.openSync(lock,'wx',0o600);fs.writeFileSync(fd,String(process.pid));fs.closeSync(fd);}catch{let alive=false;try{const pid=Number(fs.readFileSync(lock,'utf8'));process.kill(pid,0);alive=true;}catch{}if(alive){console.error('history recorder already running');process.exit(0);}fs.unlinkSync(lock);fs.writeFileSync(lock,String(process.pid),{mode:0o600});}
 const c=await connectToDaemon({target:{kind:'instance',home:'__PASEO_HOME__'}}),api=createPaseoApi(c);
 const recorders=new Map(),starting=new Map();let closing=false,busy=false;
 const reconcile=async()=>{if(closing||busy)return;busy=true;const errors=[];try{
  for(const runId of eligibleRuns(path.dirname(root))){if(closing)break;try{await ensureServices(api,path.dirname(root),runId);}catch(e){errors.push({runId,error:e.message});}}
  const bindings=JSON.parse(fs.readFileSync(path.join(root,'bindings.json'),'utf8')).bindings;
  for(const b of bindings){if(closing||recorders.has(b.runId)||starting.has(b.runId))continue;
   const r=new Recorder(b);recorders.set(b.runId,r);
   const job=r.start().catch(async()=>{errors.push({runId:b.runId,error:'recorder_start_failed'});recorders.delete(b.runId);await r.close();}).finally(()=>starting.delete(b.runId));starting.set(b.runId,job);
  }
  atomic(path.join(root,'../services/HEALTH.json'),JSON.stringify({at:now(),pid:process.pid,runs:[...recorders.keys()],errors})+'\n');
 }finally{busy=false;}};
 const timer=setInterval(()=>void reconcile(),10000);
 const close=async()=>{if(closing)return;closing=true;clearInterval(timer);await Promise.allSettled([...starting.values()]);await Promise.allSettled([...recorders.values()].map(r=>r.close()));await api.dispose();await c.close();try{fs.unlinkSync(lock);}catch{}process.exit(0);};
 process.on('SIGTERM',close);process.on('SIGINT',close);await reconcile();
}
