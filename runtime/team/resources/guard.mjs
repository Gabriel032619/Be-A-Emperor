import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {defineTool} from '__PASEO_HOME__/integrations/deepseek-harness/node_modules/@deepseek-ai/dsh-tools/lib/index.js';
import {selectBinding} from '../services/scope.mjs';import {query} from './core.mjs';
export const name='paseo-experiment-resources';export const inject=['tools'];
export const ALLOWED=['list_experiment_resources','check_experiment_resource','report_experiment_resource'];
export function apply(ctx){
 const home=path.dirname(fileURLToPath(import.meta.url)),root=path.dirname(home);
 const log=e=>fs.appendFileSync(path.join(home,'guard-audit.jsonl'),JSON.stringify({...e,pid:process.pid,at:new Date().toISOString()})+'\n',{mode:0o600});
 const output={schema:{type:'string'},render:(_a,v)=>[{type:'text',text:v}]};
 const call=(action,args)=>{const b=selectBinding(root,'resources',{agentId:process.env.PASEO_AGENT_ID});return Promise.resolve(JSON.stringify(query(root,b.runId,action,args)));};
 ctx.tools.register(defineTool({name:ALLOWED[0],description:'只列本 run 的最多20条脱敏资源索引；不会显示地址、密钥、SSH账号或私有仓库路径。',parameters:{kind:{type:'string',description:'可选 api、ssh、github 或 data'}},output,execute:a=>call('list',a)}));
 ctx.tools.register(defineTool({name:ALLOWED[1],description:'按资源ID检查配置字段完整性。不会进行网络连接、扣实验预算；configured不代表连通性已验证。',parameters:{id:{type:'string',required:true}},output,execute:a=>call('check',a)}));
 ctx.tools.register(defineTool({name:ALLOWED[2],description:'依据用户或本 run 已完成工单的真实证据登记可用状态。不得凭猜测标available。只更新观察记录，不修改凭据或启动实验。',parameters:{id:{type:'string',required:true},status:{type:'string',required:true,description:'available、unavailable、unknown'},reason:{type:'string',required:true,description:'none、authorization、quota、timeout、not_found、other'}},output,execute:a=>call('report',a)}));
 ctx.tools.guard(exec=>{if(ALLOWED.includes(exec.name))return;log({event:'tool_denied',name:exec.name??'unknown'});return '礼部只可使用本项目的脱敏资源目录工具。';});
 ctx.on('agent/created',({agent})=>{agent.ctx.tools.restrict({allow:ALLOWED});const names=agent.ctx.tools.definitions(agent).map(t=>t.name);if(names.length!==ALLOWED.length||names.some(n=>!ALLOWED.includes(n)))throw Error('Unexpected resource tools');log({event:'agent_guarded',agentId:agent.id,visibleTools:names});});log({event:'guard_installed'});
}
