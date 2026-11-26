import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {defineTool} from '__PASEO_HOME__/integrations/deepseek-harness/node_modules/@deepseek-ai/dsh-tools/lib/index.js';
import {readSettings,updateSettings} from './settings.mjs';
export const name='paseo-treasury-settings';
export const inject=['tools'];
export const ALLOWED=['get_treasury_settings','set_treasury_alert','get_treasury_usage'];
export function apply(ctx) {
 const home=path.dirname(fileURLToPath(import.meta.url));
 const log=e=>fs.appendFileSync(path.join(home,'guard-audit.jsonl'),JSON.stringify({...e,at:new Date().toISOString(),pid:process.pid})+'\n',{mode:0o600});
 const output={schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]};
 ctx.tools.register(defineTool({name:ALLOWED[0],description:'读取户部当前人民币提醒阈值、开关与revision。修改前必须先读取。',parameters:{},output,
  execute(){return Promise.resolve(JSON.stringify(readSettings(home)));}}));
 ctx.tools.register(defineTool({name:ALLOWED[1],description:'按用户明确要求按渠道修改余额提醒阈值或开关。先get_treasury_settings，再提交expectedRevision。仅修改提醒；查询仍每120秒一次，接收人仍为丞相。不改额度、凭据、充值或业务任务。成功后按返回值告知用户。后台告警复核期间禁止修改。',parameters:{channelOrigin:{type:'string',description:'可选，指定渠道 origin（例如 https://api.deepseek.com）；从快照确认准确值。省略时修改默认提醒设置。'},thresholdCny:{type:'number',description:'人民币提醒阈值，0.01至1000000，最多两位小数；余额严格低于它时通知。'},enabled:{type:'boolean',description:'仅用户明确要求暂停或恢复提醒时设置。'},expectedRevision:{type:'number',required:true,description:'刚读取的revision，防止覆盖他人修改。'}},output,
  execute(args,exec){
   let access;try{access=JSON.parse(fs.readFileSync(path.join(home,'turn-access',exec.agent.id+'.json'),'utf8'));}catch{}
   if(!access?.allowSettings||access.pid!==process.pid)throw Error('只有普通对话可修改提醒，后台自动复核不得修改。');
   return Promise.resolve(JSON.stringify(updateSettings(home,args,{actor:'treasury:'+exec.agent.id})));
  }}));
 ctx.tools.register(defineTool({name:ALLOWED[2],description:'读取本团队各员工 token、上下文占用、共享网关结算速度与已交吏部的报告。只读；未知用量不当作零；不重启员工。',parameters:{},output,execute(){const bindings=JSON.parse(fs.readFileSync(path.join(home,'bindings.json'),'utf8')).bindings;const b=bindings.find(x=>x.agentId===process.env.PASEO_AGENT_ID);if(!b)throw Error('当前户部未绑定团队');const s=JSON.parse(fs.readFileSync(path.join(home,'usage/snapshot.json'),'utf8'));return Promise.resolve(JSON.stringify({at:s.at,enabled:s.enabled,recipient:s.recipient,run:s.runs.find(r=>r.runId===b.runId),reports:s.reports.filter(r=>r.runId===b.runId).slice(-3),coverage:s.coverage}));}}));
 ctx.tools.guard(exec=>{if(ALLOWED.includes(exec.name))return;log({event:'tool_denied',name:exec.name??'unknown'});return '户部只可读取余额和用量快照、读取和修改低余额提醒设置。';});
 ctx.on('agent/created',({agent})=>{agent.ctx.tools.restrict({allow:ALLOWED});const names=agent.ctx.tools.definitions(agent).map(t=>t.name);if(names.length!==ALLOWED.length||names.some(n=>!ALLOWED.includes(n)))throw Error('Unexpected scoped tools in treasury');log({event:'agent_guarded',agentId:agent.id,visibleTools:names});});
 log({event:'guard_installed'});
}
