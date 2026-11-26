import fs from 'node:fs';import path from 'node:path';
import {connectToDaemon} from '__CLI_ROOT__/dist/utils/client.js';
import {createPaseoApi} from '__CLI_ROOT__/node_modules/@getpaseo/client/dist/index.js';
import {ROOT,ROLES,read,write,now,hash,uuid,marker,makePrompt,extractReply,report} from './core.mjs';
import {ensureRoster} from './roster.mjs';
const home=path.join(ROOT,'review'),jobsDir=path.join(home,'jobs');
export class Runner {
 constructor(c,api,root=ROOT){this.root=root;this.home=path.join(root,'review');this.jobsDir=path.join(this.home,'jobs');this.c=c;this.api=api;this.closed=false;this.busy=false;this.agents=new Map();this.subs=new Map();this.outcomes=new Map();this.lastError=null;}
 save(job){write(path.join(this.jobsDir,job.id,'job.json'),job);}
 all(){return fs.readdirSync(this.jobsDir).filter(n=>fs.existsSync(path.join(this.jobsDir,n,'job.json'))).map(n=>read(path.join(this.jobsDir,n,'job.json'))).sort((a,b)=>a.createdAt.localeCompare(b.createdAt));}
 async agent(id){const {agent}=await this.c.fetchAgent({agentId:id});return agent;}
 async entries(id,expected){let cursor,items=[];for(let i=0;i<30;i++){const p=await this.c.fetchAgentTimeline(id,{direction:cursor?'before':'tail',...(cursor?{cursor}:{}),limit:100,projection:'projected',timeout:15000});if(p.error)throw Error('Timeline unavailable');items=[...p.entries,...items];if(extractReply(items,expected).state!=='not_observed'||!p.hasOlder)return items;cursor=p.startCursor;}throw Error('Round marker outside inspected history window');}
 poke(){if(this.closed)return;this.dirty=true;if(this.timer||this.busy)return;this.timer=setTimeout(()=>{this.timer=null;void this.tick();},400);}
 async start(){const directory=await this.api.agents.list({filter:{includeArchived:true},subscribe:{}});this.directory=directory;
  const accept=a=>{const old=this.agents.get(a.id);this.agents.set(a.id,a);if(a.labels?.['team.review']==='true'&&!this.subs.has(a.id)){const sub=this.api.agents.ref(a.id).timeline.subscribe(({event})=>{if(['turn_completed','turn_failed','turn_canceled'].includes(event.type)){this.outcomes.set(a.id,{type:event.type,at:now()});this.poke();}});this.subs.set(a.id,sub);}
   if(!old||old.status!==a.status||JSON.stringify(old.pendingPermissions)!==JSON.stringify(a.pendingPermissions))this.poke();};
  directory.entries.forEach(({agent})=>accept(agent));this.unsub=directory.subscription.subscribe({snapshot:({entries})=>entries.forEach(({agent})=>accept(agent)),update:m=>{if(m.payload?.kind==='upsert')accept(m.payload.agent);}});
  this.watch=fs.watch(this.jobsDir,{recursive:true},(_e,name)=>{if(!name||String(name).endsWith('job.json'))this.poke();});
  this.healthTimer=setInterval(()=>this.health(),10000);this.healthTimer.unref();this.poke();this.health();console.log('review_runner_ready');
 }
 health(){write(path.join(this.home,'HEALTH.json'),{at:now(),pid:process.pid,status:this.closed?'closed':'running',lastError:this.lastError});}
 async tick(){if(this.busy||this.closed)return;this.busy=true;this.dirty=false;
  try{const jobs=this.all(),activeRuns=new Set();for(const job of jobs){if(['complete','blocked','unknown','canceled'].includes(job.status))continue;if(activeRuns.has(job.runId))continue;activeRuns.add(job.runId);try{await this.advance(job);}catch(e){if(this.closed)return;job.status='blocked';job.error={at:now(),message:String(e.message).slice(0,700)};this.save(job);this.lastError={job:job.id,...job.error};console.error('review_job_blocked',job.id,job.error.message);}}
  }finally{this.busy=false;this.health();if(this.dirty)this.poke();}
 }
 async advance(job){if(job.status==='report_pending'||job.status==='report_sending'){await this.deliverReport(job);return;}
  if(!job.roster){const r=await ensureRoster(this.api,job.runId,this.root);job.roster=r.agents;this.save(job);}
  const r=String(job.round);job.deliveries[r]??={};job.responses[r]??={};
  // Both independent reports must exist before either sees the other's view.
  for(const role of ROLES){if(this.closed)return;if(job.responses[r][role])continue;const entry=job.roster[role],a=await this.agent(entry.agentId);if(!a||a.archivedAt)throw Error('Review agent unavailable: '+role);if(a.cwd!==job.project||a.workspaceId!==job.workspaceId||a.labels?.['team.run']!==job.runId||a.labels?.['team.role']!==role||a.labels?.['paseo.parent-agent-id']!==job.leadId)throw Error('Review dispatch scope mismatch: '+role);
   const expected=marker(job,job.round,role);let d=job.deliveries[r][role];
   if(!d){if(!['idle','error'].includes(a.status)||a.pendingPermissions?.length)return;
    const prompt=makePrompt(job,role,this.root);d={status:'sending',messageId:uuid('review:'+job.id+':'+r+':'+role),marker:expected,at:now(),model:a.model,provider:a.provider};job.deliveries[r][role]=d;job.status='running';this.save(job);write(path.join(this.jobsDir,job.id,'prompts',`${r}-${role}.json`),{prompt});
    this.outcomes.delete(entry.agentId);if(this.closed)return;try{await this.c.sendMessage(entry.agentId,prompt,{messageId:d.messageId,activeTurnBehavior:'steer'});d.status='sent';this.save(job);}catch{if(this.closed)return;d.status='delivery_unknown';job.status='unknown';job.error={at:now(),message:'Prompt delivery uncertain; inspect marker before any retry'};this.save(job);return;}continue;
   }
   if(a.pendingPermissions?.length){if(job.status!=='waiting_permission'){job.status='waiting_permission';this.save(job);}continue;}
   if(a.status==='running')continue;
   if(a.status!=='idle')throw Error('Review agent failed: '+role+' ('+a.status+')');
   const reply=extractReply(await this.entries(entry.agentId,expected),expected);
   if(reply.state==='foreign_message')throw Error('A different user message intervened; stop debate relay and inspect');
   if(reply.state==='not_observed'){job.status='unknown';job.error={at:now(),message:'Dispatch marker not found; no automatic resend'};this.save(job);return;}
   const end=this.outcomes.get(entry.agentId);if(end&&end.at>=d.at&&end.type!=='turn_completed')throw Error('Review turn ended without completion: '+end.type);
   if(reply.state!=='reply'){if(end&&end.at>=d.at)throw Error('Completed review has no final answer');continue;}
   const response={agentId:entry.agentId,at:now(),model:a.model,provider:a.provider,text:reply.text,sha256:hash(reply.text)};
   write(path.join(this.jobsDir,job.id,'rounds',`${r}-${role}.json`),response);job.responses[r][role]=response;d.status='complete';this.save(job);
  }
  if(ROLES.every(role=>job.responses[r][role])){if(job.round<3){job.round++;job.status='queued';this.save(job);this.poke();}
   else{const text=report(job);job.reportPath=path.join(this.jobsDir,job.id,'report.txt');fs.writeFileSync(job.reportPath,text,{mode:0o600});job.reportSha256=hash(text);job.status='report_pending';job.finishedAt=now();this.save(job);this.poke();}}
 }
 async deliverReport(job){const a=await this.agent(job.leadId);if(!a||a.archivedAt)throw Error('Lead unavailable for report');if(a.status!=='idle'||a.pendingPermissions?.length)return;
  const tag=`[御史核查完成 id=${job.id}]`;
  if(job.status==='report_sending'){const seen=extractReply(await this.entries(job.leadId,tag),tag);if(seen.state!=='not_observed'){job.status='complete';job.reportDeliveredAt=now();this.save(job);return;}job.status='unknown';job.error={at:now(),message:'Report delivery uncertain; no automatic resend'};this.save(job);return;}
  const intro=job.mode==='smoke'?'这是新增两位御史的接入验收，使用合成材料，不是本项目研究结论。两位已在你的子员工列表，继续当前项目，不重跑实验、不因此改动 GLM 的在途工单。\n':'两位御史已围绕你选定的 idea 独立核查并交换质询，以下保留双方结论。请按证据决定下一步，并把采纳/待验证/不采纳及理由记录为丞相决策。\n';
  const text=tag+'\n'+intro+`流程说明：${ROOT}/review/USAGE.txt\n完整证据：${path.join(this.jobsDir,job.id)}\n报告 SHA-256：${job.reportSha256}\n`+fs.readFileSync(job.reportPath,'utf8')+`\n后续派题：先写 {"idea":"丞相已确定的具体主张","materials":["结果/文献路径或URL"],"questions":["重点核查问题"],"constraints":[]} 到 JSON，再运行 __PASEO_HOME__/bin/paseo-team debate --run ${job.runId} --id 新的唯一题号 --brief JSON绝对路径。只对团队任务中已定案的关键 idea 使用；普通单人提问不触发。无需向两人重复发相同任务，也无需回复收到或谢谢。`;
  job.status='report_sending';job.reportMessageId=uuid('review-report:'+job.id);this.save(job);
  await this.c.sendMessage(job.leadId,text,{messageId:job.reportMessageId,activeTurnBehavior:'steer'});job.status='complete';job.reportDeliveredAt=now();this.save(job);
 }
 async close(){this.closed=true;clearInterval(this.healthTimer);clearTimeout(this.timer);this.watch?.close();this.unsub?.();for(const s of this.subs.values())s();while(this.busy)await new Promise(r=>setTimeout(r,20));await this.directory?.subscription.release();this.health();await this.c.close();}
}
if(process.argv.includes('--run')){fs.mkdirSync(jobsDir,{recursive:true,mode:0o700});const lock=path.join(home,'runner.lock');try{const fd=fs.openSync(lock,'wx',0o600);fs.writeFileSync(fd,String(process.pid));fs.closeSync(fd);}catch{let alive=false;try{const p=Number(fs.readFileSync(lock,'utf8'));if(p>0){process.kill(p,0);alive=true;}}catch{}if(alive)process.exit(0);fs.unlinkSync(lock);fs.writeFileSync(lock,String(process.pid),{mode:0o600});}
 const c=await connectToDaemon({target:{kind:'instance',home:'__PASEO_HOME__'}}),runner=new Runner(c,createPaseoApi(c));let closing=false;const close=async()=>{if(closing)return;closing=true;await runner.close();fs.unlinkSync(lock);process.exit(0);};process.on('SIGTERM',close);process.on('SIGINT',close);await runner.start();}
