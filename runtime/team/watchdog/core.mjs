import {createHash} from 'node:crypto';

export const DEFAULTS={idleMs:300000,cooldownMs:900000,maxAlertsPerEpisode:2,maxAlertsPerHour:3};
export const isSystemMessage=text=>/^\s*(?:\[(?:团队|东厂|御史|史官|系统|subagent|agent)|<system)/i.test(text??'');
export const uuid=text=>{const b=createHash('sha256').update(text).digest().subarray(0,16);b[6]=(b[6]&15)|80;b[8]=(b[8]&63)|128;const h=b.toString('hex');return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;};

// Only direct lead/user statements, never worker text, quotations or reasoning.
export function humanControl(text){
 const t=String(text??'').replace(/```[\s\S]*?```/g,'').split('\n').filter(x=>!/^\s*>/.test(x)).join('\n').trim();
 if(isSystemMessage(t))return null;
 if(/^(?:请)?(?:暂停|停止|取消|结束)(?:本次|当前|整个|这个)?(?:团队|项目|任务)(?:的运行|执行|工作)?(?:[。！!\s]*$|[，,；;])/.test(t)||/^(?:先停一下|先暂停|就到这里|不要继续了)[。！!\s]*$/.test(t))return 'paused';
 if(/^(?:请)?(?:恢复|继续)(?:本次|当前|整个|这个)?(?:团队|项目|任务)(?:的运行|执行|工作)?[。！!\s]*$/.test(t)||/^(?:\/team\s|【团队】|【本次使用团队】)/.test(t))return 'active';
 return null;
}
export function leadWaiting(text){
 const t=String(text??'').replace(/```[\s\S]*?```/g,'').split('\n').filter(x=>!/^\s*>/.test(x)).join('\n');
 return /(?:等待|等候|等|待)(?:你|您|用户)的?(?:回复|答复|决定|选择|确认|批准|指示)|(?:你|您)(?:希望|想要|更倾向|更偏向|选择|选哪|决定选)|(?:请|需要)(?:你|您|用户)(?:先|来)?(?:选择|决定|确认|批准|回复)/.test(t)&&!/(?:不需要|无需|不用)(?:你|您|用户)/.test(t);
}
export function leadCompleted(text){return /^(?:\s|[#*])*?(?:整个项目|本次团队任务|全部团队任务)(?:已经|已)(?:全部)?完成[。！!\s]*$/m.test(String(text??''));}

export function gate(input){
 const {run,control,connected,fresh=true,ready=true}=input;
 if(!control||control.status!=='active')return control?.status??'disabled';
 if(!connected||!fresh||!ready)return 'unobserved';
 if(!run)return 'missing_run';
 const people=run.nodes.filter(n=>!['unassigned','archived'].includes(n.status));
 const lead=people.find(n=>n.role==='lead');
 if(!lead||lead.status==='unknown'||lead.historyError)return 'unobserved';
 if(people.some(n=>['running','starting','initializing'].includes(n.status)))return 'working';
 if(people.some(n=>n.status==='unknown'||n.historyError))return 'unobserved';
 if(people.some(n=>n.permissions||n.status==='permission')||run.pendingApprovals?.length||input.waitingUser)return 'waiting_user';
 if(lead.status!=='idle')return 'lead_unavailable';
 return 'idle';
}

// Pure reducer: no timers or I/O, persistent episode state is supplied by caller.
export function advance(previous,input,now,config=DEFAULTS){
 const cfg={...DEFAULTS,...config},s={...previous};
 s.recentAlerts=(s.recentAlerts??[]).filter(t=>now-t<3600000);
 const workerActive=input.run?.nodes.some(n=>n.role!=='lead'&&!['sentinel','historian','treasury'].includes(n.role)&&['running','starting','initializing'].includes(n.status));
 if(workerActive){s.episode=null;s.alertCount=0;s.pendingDelivery=null;}
 const mode=gate(input);
 if(mode!=='idle'){s.idleSince=null;s.idleMs=0;s.mode=mode;return {state:s};}
 if(s.idleSince==null)s.idleSince=now;
 s.idleMs=Math.max(0,now-s.idleSince);
 if(s.pendingDelivery){s.mode=s.pendingDelivery.status==='unknown'?'delivery_unknown':'notified';return {state:s};}
 if(s.idleMs<cfg.idleMs){s.mode='observing';return {state:s};}
 if((s.alertCount??0)>=cfg.maxAlertsPerEpisode||s.recentAlerts.length>=cfg.maxAlertsPerHour){s.mode='limited';return {state:s};}
 if(s.lastAlertAt!=null&&now-s.lastAlertAt<cfg.cooldownMs){s.mode='cooldown';return {state:s};}
 s.episode??=new Date(s.idleSince).toISOString();
 const index=(s.alertCount??0)+1,messageId=uuid(`team-watchdog:${input.run.id}:${s.episode}:${index}`);
 s.mode='alert_due';
 return {state:s,alert:{messageId,episode:s.episode,index,idleSince:s.idleSince,idleMs:s.idleMs}};
}

export async function deliverAlert({state,alert,prompt,leadId,save,send,now}){
 // Write-ahead claim: an uncertain delivery is never automatically replayed.
 state.pendingDelivery={messageId:alert.messageId,status:'sending',at:now};state.lastAlertAt=now;
 state.alertCount=(state.alertCount??0)+1;state.recentAlerts=[...(state.recentAlerts??[]),now];
 await save(state);
 try{await send(leadId,prompt,{messageId:alert.messageId,activeTurnBehavior:'steer'});state.pendingDelivery.status='sent';state.mode='notified';}
 catch{state.pendingDelivery.status='unknown';state.mode='delivery_unknown';}
 await save(state);return state.pendingDelivery.status;
}

export function makePrompt({run,alert,control,root}){
 const lead=run.nodes.find(n=>n.role==='lead'),coord=run.nodes.find(n=>n.role==='coordinator');
 return `[东厂·停滞信号] 后台观察程序通知丞相；不是新的用户需求。\n`+
 `run=${run.id}，signal=${alert.messageId}。连续 ${Math.floor(alert.idleMs/60000)} 分钟没有员工执行回合；当前丞相、协调员及已接入员工均未运行。项目监测状态=${control.status}；没有检测到待用户审批。idle 不等于完成，任务板 verified_done 可能只是上阶段状态。\n`+
 `请先读取最新 ${root}/roles/lead.txt，以及 ${root}/runs/${run.id}/state.json，核对实际 agent 状态和近期已落盘的结果，不要仅凭旧消息认定员工还在工作。\n`+
 `协调员=${coord?.id??'尚未登记'}，丞相=${lead?.id}。在既有授权范围内如仍有可执行工作，向同一协调员给出一次具体下一步；保留原会话和已完成结果。输出截断时优先分块落盘、简短回报，不重复实验/API副作用。只有确认故障且无法恢复才按原规则启用砖。\n`+
 `如果正在等用户选择/审批、项目暂停或全部完成，不要强行续跑。请登记明确状态：paseo-team watchdog --run ${run.id} --state waiting_user|paused|completed --reason "具体原因"；完成状态仅用于整个任务已交付，不能把阶段验收当成项目完成。继续运行用 --state active --reason "下一项工作"。外部等待用 --state waiting_external --reason "依赖与负责人" --until ISO时间。\n`+
 `这是一次内部异常提示，不是新增预算、权限或范围授权；不代用户审批，不重启/终止进程，也不自动创建重复员工。名称已统一为丞相，稳定 role=lead 和会话 ID 保持不变。`;
}
