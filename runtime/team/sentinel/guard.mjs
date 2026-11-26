import fs from 'node:fs';
import path from 'node:path';
export const name='paseo-sentinel-readonly';
export const inject=['tools'];
export function apply(ctx) {
 const audit=path.join(path.dirname(new URL(import.meta.url).pathname),'guard-audit.jsonl');
 const log=e=>fs.appendFileSync(audit,JSON.stringify({...e,at:new Date().toISOString(),pid:process.pid})+'\n',{mode:0o600});
 // A monotonic guard denies every tool body, including future scoped tools.
 ctx.tools.guard(exec=>{log({event:'tool_denied',name:exec.name??'unknown'});return '只读哨兵没有执行工具权限。请根据注入快照汇报，不进行干预。';});
 ctx.on('agent/created',({agent})=>{agent.ctx.tools.restrict({allow:[]});const names=agent.ctx.tools.definitions(agent).map(t=>t.name);if(names.length)throw Error('Unexpected scoped tools in sentinel');log({event:'agent_guarded',agentId:agent.id,visibleTools:names});});
 log({event:'guard_installed'});
}
