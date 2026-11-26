import {readFileSync} from "node:fs";
import {join} from "node:path";
import {createHash} from "node:crypto";
// Only adds a prompt anchor to an existing completion notice. No new sends/turns.
export function contextPrompt(root:string, runId:string):string {
  if(!/^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(runId))return "";
  try {
    const role=readFileSync(join(root,"roles/lead.txt"),"utf8");
    const protocol=readFileSync(join(root,"treasury/usage/PROTOCOL.txt"),"utf8");
    let policy="";
    try { const config=JSON.parse(readFileSync(join(root,"config.json"),"utf8"));
      policy=JSON.stringify({defaults:config.contextDefaults,employees:Object.fromEntries(Object.entries(config.employees??{}).map(([r,e])=>[r,(e as {contextPolicy?:unknown}).contextPolicy]))});
    } catch { /* An unconfigured team uses the documented defaults. */ }
    const version=createHash("sha256").update(role+"\n"+protocol+"\n"+policy).digest("hex").slice(0,12);
    let pending=false;
    try { const data=JSON.parse(readFileSync(join(root,"runs",runId,"context-maintenance.json"),"utf8"));
      pending=Array.isArray(data.items)&&data.items.some((x:{status?:string})=>x.status&&!['completed','verified','cancelled','resolved','compacted_verified_used','effective_compaction_accepted_no_successor_needed','superseded_by_verified_maintenance'].includes(x.status));
    } catch { /* A run without a maintenance item needs no maintenance action. */ }
    const anchor=`\n[常驻岗位prompt版本 ${version}] 版本改变或恢复后按上方路径加载最新岗位规则；版本未变不重复读取整份规则。派工/工单边界执行 node ${root}/configuration/context.mjs --role lead；本次目标员工也按 role 读取其四项额度。只传短策略，不全读配置。\n`;
    return anchor+`\n实验资源（测试API、SSH、GitHub、数据）有需求或认证故障时触发礼部：先读 ${root}/resources/PROTOCOL.txt，resolve --run ${runId} --role resources；只传资源编号，不传凭据，不迁移在途连接。\n`+(pending?readFileSync(join(root,"treasury/usage/TRIGGER.txt"),"utf8").slice(0,1800):"");
  } catch { return ""; } // Missing optional maintenance files must not break normal progress.
}
