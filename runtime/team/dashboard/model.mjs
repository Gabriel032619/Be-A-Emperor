import crypto from 'node:crypto';
import {normalizeTasks,userApprovals} from './approvals.mjs';
export const ROLE_INFO={
 lead:{label:'丞相',name:'丞相',group:'decision',glyph:'◈'},coordinator:{label:'吏部 · 调度',name:'吏部',group:'coordination',glyph:'⌘'},
 engineer:{label:'工部 · 工程',name:'工部',group:'execution',glyph:'⌁'},code:{label:'将作监 · 代码',name:'将作监',group:'execution',glyph:'⟨⟩'},research:{label:'格物院 · 研究',name:'格物院',group:'execution',glyph:'⌕'},ideas:{label:'参谋院 · 献策',name:'参谋院',group:'execution',glyph:'✧'},visual:{label:'画院 · 绘图',name:'画院',group:'execution',glyph:'◉'},writer:{label:'翰林院 · 撰文',name:'翰林院',group:'execution',glyph:'¶'},brick:{label:'砖',name:'砖',group:'execution',glyph:'▧'},
 review_codex:{label:'御史 · 甲席',name:'御史',group:'review',glyph:'⚖'},review_claude:{label:'御史 · 乙席',name:'御史',group:'review',glyph:'⚖'},resources:{label:'礼部 · 资源',name:'礼部',group:'observation',glyph:'◇'},treasury:{label:'户部 · 司库',name:'户部',group:'observation',glyph:'◫'},sentinel:{label:'东厂 · 哨兵',name:'东厂',group:'observation',glyph:'◎'},historian:{label:'史官',name:'史官',group:'observation',glyph:'▤'}
};
export const digest=x=>crypto.createHash('sha256').update(String(x)).digest('hex').slice(0,24);
export function clean(value,limit=600){return String(value??'').replace(/\b(?:sk|sk-or-v1)-[A-Za-z0-9_-]{10,}/g,'[已隐藏凭据]').replace(/Bearer\s+[^\s"']+/gi,'Bearer [已隐藏]').replace(/((?:api[_-]?key|access[_-]?token|authorization|password|secret)\s*[=:]\s*["']?)[^\s"',;}]+/gi,'$1[已隐藏]').replace(/https?:\/\/[^\s/@]+:[^\s/@]+@/g,'https://[已隐藏]@').slice(0,limit);}
export function excerpt(text,limit=180){return clean(text,5000).replace(/```[\s\S]*?```/g,'[代码片段]').replace(/\[([^\]]+)\]\([^)]*\)/g,'$1').replace(/[#*`>]+/g,'').replace(/\s+/g,' ').trim().slice(0,limit);}
export function runtimeStatus(a){if(!a)return 'unassigned';if(a.archivedAt)return 'archived';if(a.pendingPermissions?.length)return 'permission';return ['running','idle','error','starting','initializing'].includes(a.status)?a.status:'unknown';}
export function progress(tasks){const total=tasks.length,verified=tasks.filter(t=>t.status==='verified_done').length,reported=tasks.filter(t=>t.status==='reported_done').length,attention=tasks.filter(t=>['needs_decision','blocked','failed','unknown'].includes(t.status)).length;return {total,verified,reported,attention,percent:total?Math.round(verified/total*100):null};}
export function scopedAgents(board,all,roster){const known=new Set(Object.values(board.agents??{}).map(a=>a.agentId));for(const a of Object.values(roster?.agents??{}))known.add(a.agentId);for(const t of board.takeovers??[])if(t.previous?.agentId)known.add(t.previous.agentId);const lead=board.agents?.lead?.agentId;if(lead)known.add(lead);let changed=true;while(changed){changed=false;for(const a of all){if(a.cwd!==board.project||a.workspaceId!==board.workspace)continue;if(a.labels?.['team.run']===board.run_id||known.has(a.labels?.['paseo.parent-agent-id']))if(!known.has(a.id)){known.add(a.id);changed=true;}}}return all.filter(a=>known.has(a.id)&&a.cwd===board.project&&a.workspaceId===board.workspace);}
export function messageTransfer(agentId,item,at,run,knownIds){if(item.type==='tool_call'&&item.status==='completed'&&!item.error&&/send_agent_prompt/.test(item.name??'')){
 const input=item.detail?.input,output=item.detail?.output?.output??item.detail?.output;if(input?.agentId&&knownIds.has(input.agentId)&&output?.success===true)return {id:'tool:'+agentId+':'+item.callId,at,from:agentId,to:input.agentId,kind:'message',label:'派工 / 跟进',summary:excerpt(input.prompt),source:'已完成的原生 send_agent_prompt'};
 }
 if(item.type==='user_message'){const m=/^\[团队·户部用量报告\] treasury=([a-f0-9-]{36}) report=/.exec(item.text??'');if(m&&knownIds.has(m[1]))return {id:'treasury-usage:'+digest(item.text),at,from:m[1],to:agentId,kind:'report',label:'户部用量报告 → 吏部',summary:excerpt(item.text),source:'户部后台已送达的用量信号'};}
 if(item.type==='user_message'){const m=/^\[团队·户部告警\] treasury=([a-f0-9-]{36}) incident=/.exec(item.text??'');if(m&&knownIds.has(m[1]))return {id:'treasury:'+digest(item.text),at,from:m[1],to:agentId,kind:'report',label:'户部余额告警',summary:excerpt(item.text),source:'户部后台已送达的额度通知'};}
 if(item.type==='user_message'){const m=/^\[团队自动入口\] (?:GLM|砖（接替吏部）) ([a-f0-9-]{36}) 的已授权任务有更新/.exec(item.text??'');if(m&&knownIds.has(m[1]))return {id:'relay:'+(item.clientMessageId??item.messageId??digest(item.text)),at,from:m[1],to:agentId,kind:'report',label:'阶段回报',summary:excerpt(item.text),source:'团队入口已送达的回报通知'};}
 return null;
}
export function reviewTransfers(job){const result=[],r=job.roster??{};for(const [round,entries] of Object.entries(job.deliveries??{})){for(const [role,d] of Object.entries(entries)){if(!['sent','complete'].includes(d.status)||!r[role]?.agentId)continue;const peer=role==='review_codex'?'review_claude':'review_codex';const from=Number(round)===1?job.leadId:r[peer]?.agentId;if(from)result.push({id:'review:'+d.messageId,at:d.at,from,to:r[role].agentId,kind:Number(round)===1?'message':'debate',label:Number(round)===1?'核查派题':`第 ${round} 阶段 · 交换观点`,summary:excerpt(job.brief?.idea),source:'御史通道的已确认投递记录',reviewId:job.id,synthetic:job.mode==='smoke'});}}
 if(job.reportDeliveredAt)for(const role of ['review_codex','review_claude'])if(r[role]?.agentId)result.push({id:'review-result:'+job.id+':'+role,at:job.reportDeliveredAt,from:r[role].agentId,to:job.leadId,kind:'report',label:'核查终稿',summary:excerpt(job.responses?.['3']?.[role]?.text),source:'御史通道已送达的合并报告',reviewId:job.id,synthetic:job.mode==='smoke'});return result;
}
export function makeRun({board,agents,roster,profiles={},bindings={},activity=[],notes=new Map(),reviews=[],history=null,now=new Date().toISOString(),connection='connected',reconciliations={},watchdog=null,treasury=null}){
 const scoped=scopedAgents(board,agents,roster),people=scoped.filter(a=>!a.archivedAt),byId=new Map(scoped.map(a=>[a.id,a])),tasks=normalizeTasks(board,people,clean,reconciliations);
 const pendingApprovals=userApprovals({board,people,notes,clean,tasks});
 // Explicit registration is authoritative. Runtime labels describe the original session identity.
 const takeovers=(board.takeovers??[]).filter(t=>ROLE_INFO[t.role]&&t.previous?.agentId&&t.replacementAgentId&&t.previous.agentId!==t.replacementAgentId);
 const currentIds=new Set(Object.entries(board.agents??{}).filter(([role])=>role!=='brick').map(([,a])=>a.agentId));
 const retired=new Map();for(const t of takeovers)if(!currentIds.has(t.previous.agentId))retired.set(t.previous.agentId,t);
 const activeTakeover=role=>takeovers.filter(t=>t.role===role&&t.replacementAgentId===board.agents?.[role]?.agentId).at(-1);
 const registeredAgent=(record,id)=>{const actual=record?.actual??{};return {id,cwd:board.project,workspaceId:board.workspace,provider:record?.binding?.provider,model:record?.binding?.model,...actual,status:'unknown',archivedAt:null,labels:actual.labels??{'paseo.parent-agent-id':record?.parentAgentId}};};
 const makeNode=(a,role,info,profile,related)=>{const note=a?notes.get(a.id):null;return {id:a?.id??'role:'+role,role,...info,profileName:clean(profile.name??'',100),title:clean(a?.title??profile.name??info.label,200),provider:a?.provider??profile.provider??null,model:clean(a?.model??profile.model??'',120),status:runtimeStatus(a),lastActivityAt:note?.at??a?.updatedAt??null,observedAt:note?.observedAt??null,lastMessage:clean(note?.message??'',1600),lastTool:clean(note?.tool??'',100),toolRunning:!!note?.toolRunning,liveText:!!note?.streaming,historyError:!!note?.error,todos:note?.todos??[],error:clean(a?.lastError??'',500),parentId:a?.labels?.['paseo.parent-agent-id']??null,permissions:a?.pendingPermissions?.length??0,progress:progress(related),taskIds:related.map(t=>t.id)};};
 const used=new Set(),nodes=[];
 for(const [role,info] of Object.entries(ROLE_INFO)){
  if(role==='brick'&&nodes.some(n=>n.identityRole==='brick'))continue;
  const record=board.agents?.[role]??roster?.agents?.[role],preferred=record?.agentId;
  if(preferred&&used.has(preferred))continue; // A substitute occupies a job, not a second copy at the reserve slot.
  const t=activeTakeover(role);
  const a=byId.get(preferred)??(preferred&&t?registeredAgent(record,preferred):null)??people.filter(x=>!used.has(x.id)&&!retired.has(x.id)&&x.labels?.['team.role']===role).sort((x,y)=>(y.createdAt??'').localeCompare(x.createdAt??''))[0];
  if(a)used.add(a.id);
  const profile={...(profiles[bindings[role]?.profileId??'team-'+role]??{}),...(record?.binding??{})};
  const related=['lead','coordinator'].includes(role)?tasks:tasks.filter(t=>t.role===role||t.owner===a?.id||t.owner===role);
  const node=makeNode(a,role,info,profile,related);
  if(t&&a?.id===t.replacementAgentId){
   const identity=record?.substitute??(board.agents?.brick?.agentId===a.id?'brick':a.labels?.['team.role']);
   const identityInfo=ROLE_INFO[identity]??info;
   Object.assign(node,{identityRole:identity??role,assignmentStatus:'substitute',name:identityInfo.name,label:identityInfo.name+' · 代'+info.name,glyph:identityInfo.glyph,roleLabel:info.label,replacesId:t.previous.agentId,replacementReason:clean(t.handoff?.reason??'任务板已登记接替',500),takeoverAt:t.at??null});
  }
  nodes.push(node);
 }
 for(const [id,t]of retired){
  if(used.has(id))continue;used.add(id);
  const info=ROLE_INFO[t.role],identity=ROLE_INFO[t.previous.substitute]??info,a=byId.get(id)??registeredAgent(t.previous,id),node=makeNode(a,t.role,info,t.previous.binding??{},tasks.filter(task=>task.owner===id||task.worker===id));
  const replacementId=board.agents?.[t.role]?.agentId??t.replacementAgentId;
  Object.assign(node,{group:'replaced',assignmentStatus:'replaced',roleLabel:info.label,name:identity.name,label:identity.name+' · 已替代',replacedById:replacementId,replacementReason:clean(t.handoff?.reason??'任务板已登记接替',500),takeoverAt:t.at??null});nodes.push(node);
 }
 for(const a of people.filter(a=>!used.has(a.id)))nodes.push(makeNode(a,'other',{label:'员工',name:clean(a.title,20),group:'execution',glyph:'◇'},{},[]));
 const activeNodes=nodes.filter(n=>n.group!=='replaced'),roleToId=Object.fromEntries(activeNodes.map(n=>[n.role,n.id])),ids=new Set(nodes.map(n=>n.id)),nodeById=new Map(nodes.map(n=>[n.id,n]));
 const redirect=id=>{const previous=retired.get(id);return previous?roleToId[previous.role]??id:id;};
 const edges=[];for(const n of activeNodes){
  const parent=redirect(n.parentId);
  if(parent&&parent!==n.id&&nodeById.has(parent)&&nodeById.get(parent).group!=='replaced')edges.push({id:parent+'>'+n.id,from:parent,to:n.id,kind:'structure',nativeParentId:n.parentId,redirectedByTakeover:parent!==n.parentId});
  else if(n.status==='unassigned'&&n.group==='execution'&&roleToId.coordinator!==n.id)edges.push({id:'planned:'+n.role,from:roleToId.coordinator,to:n.id,kind:'planned'});
 }
 // Display the real assigned person on work orders without rewriting their ownership records.
 for(const t of tasks){if(nodeById.has(t.owner))t.ownerLabel=nodeById.get(t.owner).label;if(nodeById.has(t.worker))t.workerLabel=nodeById.get(t.worker).label;}
 const rs=reviews.filter(j=>j.runId===board.run_id);const events=[...activity.filter(e=>ids.has(e.agentId)||ids.has(e.from)&&ids.has(e.to)),...rs.flatMap(reviewTransfers)].filter(e=>!e.from||ids.has(e.from)&&ids.has(e.to));const signal=watchdog?.lastSignal;if(signal?.status==='sent')events.push({id:'watchdog:'+signal.messageId,at:signal.at,from:signal.from,to:signal.to,agentId:signal.to,kind:'report',label:'东厂停滞提醒',summary:'全员持续空闲 '+Math.floor(signal.idleMs/60000)+' 分钟，已通知丞相核查',source:'东厂后台程序的原生投递已确认'});const eventMap=new Map();events.forEach(e=>eventMap.set(e.id,{...e,summary:clean(e.summary,400)}));const ordered=[...eventMap.values()].sort((a,b)=>(b.at??'').localeCompare(a.at??'')).slice(0,150);
 const p=progress(tasks),running=nodes.filter(n=>n.status==='running').length,permissions=nodes.filter(n=>n.status==='permission').length,errors=nodes.filter(n=>n.status==='error').length;
 return {id:board.run_id,projectName:board.project.split('/').filter(Boolean).at(-1),project:board.project,workspaceId:board.workspace,boardStatus:board.status,progress:p,counts:{total:nodes.filter(n=>n.status!=='unassigned').length,configured:activeNodes.length,replaced:nodes.length-activeNodes.length,running,permissions,errors,unassigned:nodes.filter(n=>n.status==='unassigned').length},attention:board.status==='verified_done'&&(p.verified<p.total||running>0)?'任务板的阶段验收记录不代表整个项目已完成。当前仍有在途或待验收事项。':null,nodes,edges,events:ordered,tasks,pendingApprovals,watchdog:watchdog?.mode?{...watchdog,fresh:Date.now()-Date.parse(watchdog.serviceAt)<45000}:null,treasury:treasury?{...treasury,fresh:Date.now()-Date.parse(treasury.at)<45000}:null,internalAttention:tasks.filter(t=>!t.requiresUserApproval&&['needs_decision','blocked','failed','unknown'].includes(t.status)).length,decisions:(board.decisions??[]).slice(-5).map(d=>({at:d.at,status:d.status,summary:clean(d.summary??d.reason??d.decision??'',1200)})),reviews:rs.slice().sort((a,b)=>(b.createdAt??'').localeCompare(a.createdAt??'')).slice(0,5).map(j=>({id:j.id,mode:j.mode,status:j.status,round:j.round,idea:excerpt(j.brief?.idea,250),completedAt:j.reportDeliveredAt??null})),history:history?{at:history.at,connection:history.connection,records:history.records,agents:history.agents,fresh:Date.now()-Date.parse(history.at)<45000,error:history.error??null}:null,connection,updatedAt:now};
}
