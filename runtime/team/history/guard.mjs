import {selectBinding} from '../services/scope.mjs';
import {EvidenceBudget} from './budget.mjs';
import {hash} from './archive.mjs';
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {defineTool} from '__PASEO_HOME__/integrations/deepseek-harness/node_modules/@deepseek-ai/dsh-tools/lib/index.js';
import {query} from './query.mjs';
const root=path.dirname(fileURLToPath(import.meta.url));
export const name='paseo-history-readonly';export const inject=['tools','workingDirectory'];
export function apply(ctx){
 const budget=new EvidenceBudget();
 const names=['history_checkpoint','history_search','history_read','history_verify'];
 const log=e=>fs.appendFileSync(path.join(root,'guard-audit.jsonl'),JSON.stringify({...e,pid:process.pid,at:new Date().toISOString()})+'\n',{mode:0o600});
 const spec=[
  ['history_checkpoint','读取精简交接目录、关键证据入口、运行/unknown状态和覆盖范围；原始包另存不丢失。',{}],
  ['history_search','在当前团队本地书库按相关度检索，默认4段；带recordId、原文offset和哈希。优先按任务/员工过滤；旧版本需显式include_history。',{query:{type:'string',required:true},agent_id:{type:'string'},offset:{type:'number'},limit:{type:'number'},task_id:{type:'string'},kind:{type:'string'},since:{type:'string'},until:{type:'string'},include_history:{type:'boolean'}}],
  ['history_read','按记录 ID 和检索返回offset读取原文，默认1800字符，最多3000；大任务板用json_pointer如/tasks/工单ID读取单字段，返回offset相对此字段；每轮读/检索合计8000字符。',{record_id:{type:'number',required:true},offset:{type:'number'},max_chars:{type:'number'},json_pointer:{type:'string'}}],
  ['history_verify','校验指定交接包及来源哈希，核对任务板；不授予执行或接管权限。',{sha256:{type:'string'}}]
 ];
 for(const [tool,description,parameters]of spec)ctx.tools.register(defineTool({name:tool,description,parameters,
  output:{schema:{type:'object',additionalProperties:false,properties:{text:{type:'string',required:true}}},render:(_a,v)=>[{type:'text',text:v.text}]},
  async execute(args,exec){const cwd=await ctx.workingDirectory.ensure(exec.agent,exec.signal);const binding=selectBinding(path.dirname(root),'historian',{agentId:process.env.PASEO_AGENT_ID,cwd});const marker=path.join(root,'query-turns',hash(exec.agent.id)+'.json');let turn='resumed-without-new-prompt';try{turn=JSON.parse(fs.readFileSync(marker,'utf8')).turn;}catch{}const value=budget.run(exec.agent.id,turn,tool.replace('history_',''),args,()=>query(root,binding,tool.replace('history_',''),args));log({event:'library_query',agentId:exec.agent.id,tool,responseChars:JSON.stringify(value).length,recordIds:value.results?.map(r=>r.recordId)??(value.recordId?[value.recordId]:[]),budget:value.retrievalBudget??null});return {text:JSON.stringify(value)};}
 }));
 ctx.tools.guard(exec=>names.includes(exec.name)?undefined:'史官只允许读取档案与校验交接包。');
 ctx.on('agent/created',({agent})=>{agent.ctx.tools.restrict({allow:names});const visible=agent.ctx.tools.definitions(agent).map(t=>t.name).sort();if(visible.join(',')!==[...names].sort().join(','))throw Error('Unexpected historian tools');log({event:'agent_guarded',agentId:agent.id,visibleTools:visible});});log({event:'guard_installed',libraryVersion:'local-fts5-v1',libraryBuildHash:hash(fs.readFileSync(path.join(root,'library.mjs'))),turnEvidenceChars:8000});
}
