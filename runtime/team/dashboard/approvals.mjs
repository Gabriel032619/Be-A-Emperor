import crypto from 'node:crypto';

const value=(...xs)=>xs.find(x=>typeof x==='string'&&x.trim())??'';
const entries=x=>Array.isArray(x)?x:Object.values(x??{});
const active=new Set(['pending','requested','awaiting_user','awaiting_user_approval','needs_user_approval']);
const closed=new Set(['verified_done','approved','rejected','resolved','cancelled','canceled','superseded','complete','completed']);
export const taskRevision=t=>crypto.createHash('sha256').update(JSON.stringify(t)).digest('hex');

export function normalizeTasks(board,people,clean,reconciliations={}){
 const lookup=new Map(people.map(a=>[a.id,a]));
 const agentLabel=id=>{const a=lookup.get(id),role=Object.entries(board.agents??{}).find(([,v])=>v.agentId===id)?.[0]??a?.labels?.['team.role'];return ({lead:'丞相',coordinator:'吏部 · 调度',engineer:'工部 · 工程',code:'将作监 · 代码',research:'格物院 · 研究',ideas:'参谋院 · 献策',visual:'画院 · 绘图',writer:'翰林院 · 撰文',brick:'砖',sentinel:'东厂 · 哨兵',historian:'史官',treasury:'户部 · 司库',resources:'礼部 · 资源'})[role]??clean(a?.title??'负责人未登记',120);};
 return Object.entries(board.tasks??{}).map(([id,t])=>{
  const owner=t.owner_agent_id??t.owner??t.worker_agent_id??board.agents?.[t.role]?.agentId??null;
  const worker=t.worker_agent_id??board.agents?.[t.role]?.agentId??null;
  const review=reconciliations[id];
  const followUp=review?.revision===taskRevision(t)?{checkedAt:review.checkedAt,summary:clean(review.summary,1400),evidence:(review.evidence??[]).map(e=>({at:e.at,recordId:e.recordId,agent:clean(e.agent,100),excerpt:clean(e.excerpt,1000)}))}:null;
  return {id,role:t.role??null,owner,ownerLabel:owner?agentLabel(owner):'负责人未登记',worker,workerLabel:worker?agentLabel(worker):null,status:t.status??'unknown',
   summary:clean(value(t.summary,t.status_note,t.reason,t.message),1800),reason:clean(value(t.status_note,t.reason,t.summary,t.message),1800),
   decisionOwner:(t.needs_lead_decision?.length?'丞相':null),decisionPoints:(t.needs_lead_decision??[]).filter(x=>typeof x==='string').map(x=>clean(x,600)),
   evidence:(t.evidence??[]).filter(x=>typeof x==='string').slice(0,20).map(x=>clean(x,800)),updatedAt:t.recorded_at??t.updatedAt??null,followUp};
 });
}

// Only a direct, current request in the lead's final reply is a user-facing ask.
// Future plans, quotations, internal agent requests and negative statements are excluded.
export function explicitUserAsk(text){
 const direct=/(?:请|需要|等待|等|待)(?:你|您|用户|人类)(?:来|先|明确|最终|进行)?(?:确认|批准|审批|授权|决定|选择|拍板)|(?:请你|请您|请)(?:确认|批准|授权|拍板)|(?:确认是否|批准执行|授权执行)|(?:你|您)是否(?:同意|批准|授权)|(?:是否同意|是否批准|是否授权)/;
 const future=/(?:之后|后再|再交|届时|到时|稍后|后续|以后|后面|将来|将会|将交|完成后|到齐后|如果|一旦|(?:等|待).{0,30}后|若.{0,16}则)/;
 const negative=/(?:不需要|无需|不用|不必|无需再|暂不需要|不再需要|没有.{0,8}需要|暂无.{0,8}需要).{0,16}(?:确认|批准|授权)|(?:已|已经|此前).{0,8}(?:批准|授权|确认)|确认收到|确认收悉/;
 const delegated=/(?:工程|研究员|协调员|GLM|代理|御史|工部|将作监|格物院|吏部).{0,16}(?:说|建议|要求|提到|等待)|(?:请|待|等待)(?:丞相|协调员|GLM|吏部)/;
 return String(text??'').replace(/```[\s\S]*?```/g,'').split(/\n/).filter(line=>!/^\s*>/.test(line)).join('\n').split(/[。！？\n]/).map(s=>s.replace(/^[\s#*\-\d.]+/,'').trim()).filter(s=>s&&direct.test(s)&&!future.test(s)&&!negative.test(s)&&!delegated.test(s)&&!/[“「"](?:请|需要|等待)(?:你|您)/.test(s));
}

export function userApprovals({board,people,notes,clean,tasks}){
 const leadId=board.agents?.lead?.agentId,lead=people.find(a=>a.id===leadId);if(!lead||lead.archivedAt)return [];
 const result=[],base={ownerId:leadId,ownerLabel:'丞相',requiredFrom:'你',status:'awaiting_user_approval'};
 const sources=[...entries(board.approvals).map(a=>({id:a.id,approval:a})),...Object.entries(board.tasks??{}).map(([id,t])=>({id,task:t,approval:t.approval??t.user_approval})),...entries(board.decisions).filter(d=>d.approval).map(d=>({id:d.decision_id??d.id,task:d,approval:d.approval}))];
 for(const item of sources){const a=item.approval;if(!a||closed.has(item.task?.status)||!active.has(a.status))continue;
  if(!['lead',leadId].includes(a.requestedBy??a.requested_by??a.requestedByRole)||!['user','human'].includes(a.requiredFrom??a.required_from))continue;
  result.push({...base,id:'approval:'+String(item.id??a.id??result.length),taskId:item.task?item.id:null,title:clean(value(a.title,item.id,'丞相请求批准'),160),reason:clean(value(a.reason,a.summary,item.task?.status_note,item.task?.summary,'丞相未填写原因，请查看丞相会话中的审批原文。'),1800),requestedAt:a.requestedAt??a.at??item.task?.updatedAt??null,source:'丞相登记的用户审批'});
 }
 for(const p of lead.pendingPermissions??[])result.push({...base,id:'permission:'+p.id,title:clean(value(p.title,p.name,'丞相请求权限批准'),160),reason:clean(value(p.description,p.title,'请在 Paseo 丞相会话中查看审批详情。'),1800),source:'丞相当前待批准请求',permissionKind:p.kind});
 const note=notes.get(leadId);
 const afterHuman=note?.finalAt&&(!note.lastHumanInputAt||Date.parse(note.finalAt)>Date.parse(note.lastHumanInputAt));
 if(!result.length&&lead.status==='idle'&&note?.finalReady&&afterHuman){
  const asks=explicitUserAsk(note.finalMessage);
  if(asks.length)result.push({...base,id:'lead-message:'+(note.finalMessageId??note.finalAt),title:'丞相请求你的批准',reason:clean(asks.join('；'),1800),context:clean(note.finalMessage,6000),requestedAt:note.finalAt,source:'丞相最新回复中的明确请求'});
 }
 const unique=[...new Map(result.map(a=>[a.id,a])).values()];
 for(const t of tasks)t.requiresUserApproval=unique.some(a=>a.taskId===t.id);
 return unique;
}
