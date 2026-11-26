import test from 'node:test';import assert from 'node:assert/strict';
import {runtimeStatus,progress,scopedAgents,messageTransfer,reviewTransfers,makeRun,clean} from './model.mjs';
test('treasury appears as a direct observation child and its alert draws only a known delivery',()=>{
 const id='33333333-3333-4333-8333-333333333333',treasury={id,cwd:'/p',workspaceId:'w',status:'idle',labels:{'team.role':'treasury','paseo.parent-agent-id':'lead'}};
 const r=makeRun({board,agents:[...agents,treasury],notes:new Map(),treasury:{at:new Date().toISOString(),status:'running',thresholdCny:50}});
 assert.equal(r.nodes.find(n=>n.id===id).group,'observation');assert.equal(r.nodes.find(n=>n.id===id).label,'户部 · 司库');assert.ok(r.edges.some(e=>e.from==='lead'&&e.to===id));assert.equal(r.treasury.thresholdCny,50);
 const item={type:'user_message',text:`[团队·户部告警] treasury=${id} incident=test\n余额低于50元。`};
 assert.equal(messageTransfer('lead',item,'now',null,new Set(['lead',id])).from,id);assert.equal(messageTransfer('lead',item,'now',null,new Set(['lead'])),null);
});
test('relay edges accept both original GLM and registered brick coordinator messages',()=>{
 const id='33333333-3333-4333-8333-333333333333';
 for(const label of ['GLM','砖（接替吏部）']){
  const item={type:'user_message',text:`[团队自动入口] ${label} ${id} 的已授权任务有更新，run=r。`};
  const edge=messageTransfer('lead',item,'now',null,new Set(['lead',id]));
  assert.equal(edge.from,id);assert.equal(edge.to,'lead');assert.equal(edge.kind,'report');
  assert.equal(messageTransfer('lead',item,'now',null,new Set(['lead'])),null);
 }
});
const board={run_id:'r',project:'/p',workspace:'w',status:'verified_done',agents:{lead:{agentId:'lead'},coordinator:{agentId:'coord'}},tasks:{done:{role:'engineer',status:'verified_done'},claim:{role:'research',status:'reported_done'},open:{role:'engineer',status:'needs_decision'}}};
const agents=[{id:'lead',cwd:'/p',workspaceId:'w',status:'idle',labels:{}},{id:'coord',cwd:'/p',workspaceId:'w',status:'running',labels:{'paseo.parent-agent-id':'lead'}},{id:'worker',cwd:'/p',workspaceId:'w',status:'idle',labels:{'paseo.parent-agent-id':'coord','team.role':'engineer'}},{id:'stranger',cwd:'/private',workspaceId:'other',status:'running',labels:{'team.run':'r'}}];
test('idle and reported completion do not become verified progress',()=>{assert.equal(runtimeStatus(agents[0]),'idle');assert.equal(runtimeStatus({...agents[0],pendingPermissions:[{id:'p'}]}),'permission');assert.equal(runtimeStatus(null),'unassigned');assert.deepEqual(progress(Object.values(board.tasks)),{total:3,verified:1,reported:1,attention:1,percent:33});assert.equal(progress([]).percent,null);});
test('scope follows actual parentage but never crosses the project workspace',()=>{assert.deepEqual(scopedAgents(board,agents,null).map(a=>a.id),['lead','coord','worker']);});
test('stale run success shows unresolved work instead of a finished project',()=>{const r=makeRun({board,agents,notes:new Map()});assert.equal(r.progress.verified,1);assert.ok(r.attention);assert.equal(r.counts.running,1);assert.equal(r.nodes.find(n=>n.role==='visual').status,'unassigned');assert.equal(r.nodes.find(n=>n.role==='engineer').progress.total,2);assert.ok(!r.nodes.some(n=>n.id==='stranger'));});
test('only successful, identified sends produce transmission edges',()=>{const tool={type:'tool_call',name:'mcp__paseo__send_agent_prompt',status:'completed',error:null,callId:'call',detail:{input:{agentId:'worker',prompt:'review this'},output:{output:{success:true}}}};const ids=new Set(['lead','worker']);assert.equal(messageTransfer('lead',tool,'now',null,ids).to,'worker');assert.equal(messageTransfer('lead',{...tool,status:'failed'},'now',null,ids),null);assert.equal(messageTransfer('lead',{...tool,detail:{...tool.detail,output:{success:false}}},'now',null,ids),null);assert.equal(messageTransfer('lead',tool,'now',null,new Set()),null);assert.equal(messageTransfer('lead',{type:'user_message',text:'I heard worker did something'},'now',null,ids),null);});
test('review transmission uses confirmed deliveries, preserves source and marks synthetic tests',()=>{const j={id:'test',leadId:'lead',mode:'smoke',brief:{idea:'idea'},roster:{review_codex:{agentId:'a'},review_claude:{agentId:'b'}},deliveries:{'1':{review_codex:{status:'sending',messageId:'1'}},'2':{review_codex:{status:'sent',messageId:'2',at:'now'}}}};const t=reviewTransfers(j);assert.equal(t.length,1);assert.equal(t[0].from,'b');assert.equal(t[0].to,'a');assert.equal(t[0].synthetic,true);});
test('published excerpts redact common secrets and keep untrusted strings as data',()=>{const x=clean('api_key=sk-1234567890123456 Bearer 0123456789 secret=abc');assert.ok(!x.includes('1234567890123456'));assert.ok(!x.includes('0123456789'));assert.ok(!x.includes('secret=abc'));assert.equal(clean('<script>bad</script>'),'<script>bad</script>');});
