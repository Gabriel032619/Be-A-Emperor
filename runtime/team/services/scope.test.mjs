import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {selectBinding,assertAgent,assertPromptScope,assertCaller} from './scope.mjs';
import {ensureServices,eligibleRuns} from './enroll.mjs';
function fixture(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'team-scope-')),root=path.join(dir,'teams/team');
 const write=(p,d)=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,JSON.stringify(d));};
 fs.mkdirSync(path.join(root,'services'),{recursive:true});fs.copyFileSync(new URL('./store.py',import.meta.url),path.join(root,'services/store.py'));fs.mkdirSync(path.join(root,'resources'),{recursive:true});fs.copyFileSync(new URL('../resources/notes.py',import.meta.url),path.join(root,'resources/notes.py'));
 const boards={},rows=[],agents=new Map(),creates=[];
 for(const id of ['a','b']){
  const s={run_id:id,createdAt:'2026-11-26T10:00:00Z',workspace:'ws-'+id,project:'/same-project',agents:{lead:{agentId:'lead-'+id}},tasks:{keep:{status:'running'}},events:[]};boards[id]=s;write(path.join(root,'runs',id,'state.json'),s);
  agents.set('lead-'+id,{id:'lead-'+id,workspaceId:s.workspace,cwd:s.project,labels:{},status:'idle'});
  for(const role of ['historian','sentinel']){const b={runId:id,leadId:'lead-'+id,workspaceId:s.workspace,cwd:s.project,agentId:role+'-'+id};if(role==='historian')rows.push(b);}
 }
 write(path.join(root,'history/bindings.json'),{bindings:rows});write(path.join(root,'sentinel/bindings.json'),{bindings:[]});
 write(path.join(root,'services/config.json'),{installedAt:'2026-11-26T09:00:00Z',autoEnrollNewRuns:true,runs:[]});
 write(path.join(dir,'config.json'),{daemon:{agentProfiles:[{id:'team-historian',name:'史官',provider:'team-historian-deepseek',model:'deepseek-mine',thinkingOptionId:'high'},{id:'team-resources',name:'礼部',provider:'team-resources-deepseek',model:'deepseek-resource'},{id:'sentinel-custom',name:'东厂',provider:'team-sentinel-deepseek',model:'deepseek-other'}]}});
 const api={agents:{ref:id=>({refresh:async()=>agents.has(id)?{agent:agents.get(id)}:null,current:()=>agents.get(id)})},workspaces:{ref:ws=>({agents:{create:async input=>{assert.equal(input.prompt,undefined,'enrollment must never start a model turn');creates.push(input);const a={id:input.agentId,workspaceId:ws,cwd:'/same-project',labels:{...input.labels,'paseo.parent-agent-id':input.parent},provider:input.config.provider.split('/')[0],model:input.config.provider.split('/').slice(1).join('/'),status:'idle'};agents.set(a.id,a);return {current:()=>a};}}})}};
 return {dir,root,write,boards,rows,agents,api,creates,close:()=>fs.rmSync(dir,{recursive:true,force:true})};
}
test('same cwd never selects another run; explicit identity required',()=>{const f=fixture();try{
 assert.equal(selectBinding(f.root,'historian',{agentId:'historian-b',cwd:'/same-project'}).runId,'b');
 assert.throws(()=>selectBinding(f.root,'historian',{cwd:'/same-project'}),/explicit/);
 assert.throws(()=>selectBinding(f.root,'historian',{agentId:'historian-a',runId:'b'}),/cross-project/);
 assert.throws(()=>selectBinding(f.root,'historian',{runId:'missing'}));
}finally{f.close();}});
test('binding and roster scope drift fail closed',()=>{const f=fixture();try{
 f.boards.a.workspace='wrong';f.write(path.join(f.root,'runs/a/state.json'),f.boards.a);assert.throws(()=>selectBinding(f.root,'historian',{runId:'a'}),/scope mismatch/);
 f.boards.a.workspace='ws-a';f.boards.a.agents.historian={agentId:'historian-b'};f.write(path.join(f.root,'runs/a/state.json'),f.boards.a);assert.throws(()=>selectBinding(f.root,'historian',{runId:'a'}),/roster/);
}finally{f.close();}});
test('explicit foreign target rejected before prompt is sent',()=>{
 assert.throws(()=>assertPromptScope({runId:'chat-b'},[{type:'text',text:'校验 run=chat-a。'}]),/cross-project/);
 assert.throws(()=>assertPromptScope({runId:'chat-b'},[{type:'text',text:'run_id=chat-a'}]),/cross-project/);
 assert.doesNotThrow(()=>assertPromptScope({runId:'chat-b'},[{type:'text',text:'run=chat-b；史料里曾出现其他项目名。'}]));
});
test('wrong role/run/parent/workspace is not a service instance',()=>{const f=fixture();try{
 const b=f.rows[0],a={id:b.agentId,workspaceId:b.workspaceId,cwd:b.cwd,labels:{'team.role':'historian','team.run':b.runId,'paseo.parent-agent-id':b.leadId}};
 assertAgent(a,b,'historian');for(const key of ['team.role','team.run','paseo.parent-agent-id'])assert.throws(()=>assertAgent({...a,labels:{...a.labels,[key]:'wrong'}},b,'historian'));
 assert.throws(()=>assertAgent({...a,workspaceId:'other'},b,'historian'));
 assert.throws(()=>assertCaller(f.boards.a,'lead-b'),/another team/);
}finally{f.close();}});
test('enroll binds separate idle services and is idempotent without changing business work',async()=>{const f=fixture();try{
 const a=await ensureServices(f.api,f.root,'a'),b=await ensureServices(f.api,f.root,'b');await ensureServices(f.api,f.root,'a');
 assert.equal(f.creates.length,6);assert.notEqual(a.historian.agentId,b.historian.agentId);assert.notEqual(a.sentinel.agentId,b.sentinel.agentId);assert.notEqual(a.resources.agentId,b.resources.agentId);assert.equal(a.resources.model,'deepseek-resource');
 for(const id of ['a','b']){const board=JSON.parse(fs.readFileSync(path.join(f.root,'runs',id,'state.json')));assert.deepEqual(board.tasks,{keep:{status:'running'}});assert.equal(board.agents.historian.parentAgentId,'lead-'+id);assert.equal(board.agents.sentinel.parentAgentId,'lead-'+id);}
 assert.equal(a.historian.model,'deepseek-mine');assert.equal(a.sentinel.model,'deepseek-other');
 assert.deepEqual(eligibleRuns(f.root),['a','b']);
}finally{f.close();}});
test('a stale service id from another project cannot be adopted or overwrite state',async()=>{const f=fixture();try{
 f.agents.set('historian-a',{id:'historian-a',workspaceId:'ws-b',cwd:'/same-project',labels:{'team.role':'historian','team.run':'b','paseo.parent-agent-id':'lead-b'}});
 await assert.rejects(()=>ensureServices(f.api,f.root,'a'),/identity mismatch/);assert.equal(f.creates.length,0);
 assert.equal(JSON.parse(fs.readFileSync(path.join(f.root,'runs/a/state.json'))).agents.historian,undefined);
}finally{f.close();}});
test('same-run reviewers can read history while foreign reviewers are rejected',()=>{const f=fixture();try{
 f.write(path.join(f.root,'review/rosters/a.json'),{runId:'a',workspaceId:'ws-a',leadId:'lead-a',agents:{review_codex:{agentId:'review-a'}}});
 assert.doesNotThrow(()=>assertCaller(f.boards.a,'review-a',f.root));
 assert.throws(()=>assertCaller(f.boards.b,'review-a',f.root),/another team/);
 f.write(path.join(f.root,'review/rosters/a.json'),{runId:'b',workspaceId:'ws-a',leadId:'lead-a',agents:{review_codex:{agentId:'review-a'}}});
 assert.throws(()=>assertCaller(f.boards.a,'review-a',f.root),/roster scope/);
}finally{f.close();}});
