import test from 'node:test';
import assert from 'node:assert/strict';
import {makeRun,clean} from './model.mjs';
import {explicitUserAsk,taskRevision} from './approvals.mjs';

const at='2026-11-26T00:25:00+08:00';
const board={run_id:'r',project:'/p',workspace:'w',agents:{lead:{agentId:'l'},coordinator:{agentId:'c'},engineer:{agentId:'e'}},tasks:{old:{role:'engineer',worker_agent_id:'e',owner_agent_id:'c',status:'needs_decision',status_note:'60 秒超时，需要内部裁决',needs_lead_decision:['调整为 300 秒'],updatedAt:at}}};
const people=[{id:'l',cwd:'/p',workspaceId:'w',status:'idle'},{id:'c',cwd:'/p',workspaceId:'w',status:'idle'},{id:'e',cwd:'/p',workspaceId:'w',status:'error',pendingPermissions:[{id:'worker-p',title:'worker permission'}]}];
const render=(extra={})=>makeRun({board,agents:people,...extra});
const final=(text,extras={})=>new Map([['l',{finalMessage:text,finalMessageId:'m',finalAt:at,finalReady:true,...extras}]]);

test('internal decisions, worker permissions and worker errors never count as user approvals',()=>{
 const r=render();assert.equal(r.pendingApprovals.length,0);assert.equal(r.internalAttention,1);assert.equal(r.tasks[0].reason,'60 秒超时，需要内部裁决');assert.equal(r.tasks[0].ownerLabel,'吏部 · 调度');assert.equal(r.tasks[0].workerLabel,'工部 · 工程');assert.equal(r.tasks[0].decisionOwner,'丞相');
});
test('a current explicit lead request includes reason and accountable owner',()=>{
 const r=render({notes:final('方案及预算已写好。请你批准开始正式实验，最多消耗 20 次调用。')});assert.equal(r.pendingApprovals.length,1);assert.match(r.pendingApprovals[0].reason,/20 次调用/);assert.equal(r.pendingApprovals[0].ownerId,'l');assert.equal(r.pendingApprovals[0].ownerLabel,'丞相');assert.equal(render({notes:final('请确认以下实验范围。')}).pendingApprovals.length,1);
});
test('future, internal, quoted, completed and negated requests are excluded',()=>{
 for(const s of ['三份结果到齐后，我定主候选，送两位御史辩论，再交你确认。','之后需要你批准。','等报告到达后，请确认实验范围。','后面需要你确认。','眼下不需要你做决定。','目前无需你批准执行。','已经获得你的批准，继续执行。','请丞相批准正式测试。','工程说需要你批准。','> 请你批准执行。','示例：“请你批准执行”。','```\n请你批准执行。\n```'])assert.equal(explicitUserAsk(s).length,0,s);
});
test('a human response or newer lead reply removes the old natural-language request',()=>{
 assert.equal(render({notes:final('请你批准执行。',{lastHumanInputAt:'2026-11-26T00:26:00+08:00'})}).pendingApprovals.length,0);
 assert.equal(render({notes:final('继续进行内部核查，目前没有需要你批准的事项。')}).pendingApprovals.length,0);
 assert.equal(render({notes:final('请你批准执行。',{finalReady:false})}).pendingApprovals.length,0);
 assert.equal(render({agents:people.map(p=>p.id==='l'?{...p,status:'running'}:p),notes:final('请你批准执行。')}).pendingApprovals.length,0);
});
test('only the lead native pending requests are shown, without sensitive tool payloads',()=>{
 const r=render({agents:people.map(p=>p.id==='l'?{...p,pendingPermissions:[{id:'lead-p',title:'批准丞相计划',description:'需要确认正式实验范围',kind:'plan',input:{secret:'DO_NOT_PUBLISH'}}]}:p)});
 assert.equal(r.pendingApprovals.length,1);assert.match(r.pendingApprovals[0].reason,/实验范围/);assert.ok(!JSON.stringify(r.pendingApprovals).includes('DO_NOT_PUBLISH'));
});
test('structured user approvals require lead provenance and unresolved status',()=>{
 const item={...board.tasks.old,approval:{status:'pending',requestedBy:'l',requiredFrom:'user',reason:'需要确认实验范围'}};
 const b={...board,tasks:{old:item}};assert.equal(render({board:b}).pendingApprovals.length,1);assert.equal(render({board:b}).tasks[0].requiresUserApproval,true);
 assert.equal(render({board:{...b,tasks:{old:{...item,status:'verified_done'}}}}).pendingApprovals.length,0);
 assert.equal(render({board:{...b,tasks:{old:{...item,approval:{...item.approval,requestedBy:'e'}}}}}).pendingApprovals.length,0);
 assert.equal(render({board:{...b,tasks:{old:{...item,approval:{...item.approval,requiredFrom:'lead'}}}}}).pendingApprovals.length,0);
});
test('reconciliation annotates matching old records without changing verification and expires on task edits',()=>{
 const follow={revision:taskRevision(board.tasks.old),summary:'超时已修复，旧实验因转向暂停，状态尚未回写',checkedAt:at,evidence:[{recordId:123,agent:'丞相',at,excerpt:'工程完成，但未继续实验'}]};
 const r=render({reconciliations:{old:follow}});assert.equal(r.tasks[0].followUp.summary,follow.summary);assert.equal(r.tasks[0].status,'needs_decision');assert.equal(r.progress.verified,0);assert.equal(r.pendingApprovals.length,0);
 const changed={...board,tasks:{old:{...board.tasks.old,status_note:'新的问题'}}};assert.equal(render({board:changed,reconciliations:{old:follow}}).tasks[0].followUp,null);
});
