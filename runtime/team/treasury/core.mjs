import crypto from 'node:crypto';
export const THRESHOLD=50,INTERVAL_MS=120000;
export const uuid=text=>{const b=crypto.createHash('sha256').update(text).digest().subarray(0,16);b[6]=(b[6]&15)|80;b[8]=(b[8]&63)|128;const s=b.toString('hex');return `${s.slice(0,8)}-${s.slice(8,12)}-${s.slice(12,16)}-${s.slice(16,20)}-${s.slice(20)}`;};
export const fresh=q=>q?.status==='ok'&&!q.stale&&q.currency?.type==='CNY'&&Number.isFinite(q.remaining)&&Number.isFinite(Date.parse(q.checkedAt));
export function plan(previous,{quota,scope,bindings,now=Date.now(),threshold=THRESHOLD,enabled=true}){
 const state={...previous,incidents:[...(previous.incidents??[])]};const due=[];
 const policy=threshold+':'+enabled;
 if((state.policy??'50:true')!==policy){state.episode=null;state.policyGeneration=(state.policyGeneration??0)+1;}state.policy=policy;
 if(!enabled){state.episode=null;state.mode='disabled';return {state,due};}
 if(state.scope!==scope){state.scope=scope;state.episode=null;}
 if(!fresh(quota)||now-Date.parse(quota.checkedAt)>150000||Date.parse(quota.checkedAt)>now+10000){state.mode='unavailable';return {state,due};}
 if(quota.unlimited||quota.remaining>=threshold){state.episode=null;state.mode='watching';return {state,due};}
 state.mode='low';state.episode??=uuid(scope+':'+policy+':'+(state.policyGeneration??0)+':'+quota.checkedAt);
 for(const b of bindings){const id=uuid(state.episode+':'+b.runId);if(state.incidents.some(x=>x.id===id))continue;
  const incident={id,episode:state.episode,scope,runId:b.runId,leadId:b.leadId,agentId:b.agentId,threshold,quota,status:'pending',createdAt:new Date(now).toISOString()};
  state.incidents.push(incident);due.push(id);
 }
 // Retain unresolved deliveries and a bounded audit history.
 const terminal=state.incidents.filter(i=>['sent','recovered','superseded','delivery_unknown'].includes(i.status));
 const keep=new Set(terminal.slice(-50).map(i=>i.id));state.incidents=state.incidents.filter(i=>!terminal.includes(i)||keep.has(i.id));
 return {state,due};
}
export function leadPrompt(incident,quota,report){
 const local=new Date(quota.checkedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
 return `[团队·户部告警] treasury=${incident.agentId} incident=${incident.id}\n`+
 `户部监测到${incident.channelOrigin??"共享渠道"} 当前 key 剩余额度 ¥${quota.remaining.toFixed(2)}，已低于用户设定的 ¥${incident.threshold.toFixed(2)}。查询时间：${local}（北京时间）。来源：${quota.sourceUrl}\n`+
 `用户已明确要求你收到此告警后转告本人。请在你的会话中直接、简短告知用户当前金额、阈值和时间。这是该渠道当前 key 的余额，不是实验次数预算。\n`+
 (report?`户部 DeepSeek 复核：${String(report).slice(0,1400)}\n`:'户部模型复核暂不可用；此条由后台基于最新真实额度直接送达，金额以本条结构化查询为准。\n')+
 `这是额度提醒，不是新的研究任务或暂停指令；不充值、不申请加额、不更换模型/凭据、不重跑实验、不改变现有工作。无需回复户部“收到”或再派一条确认任务。同一持续低余额阶段只通知一次。`;
}
export async function deliver(incident,{quota,report,save,send}){
 if(incident.status==='sent'||incident.status==='sending'||incident.status==='delivery_unknown')return;
 incident.status='sending';incident.messageId=uuid('treasury-lead:'+incident.id);await save();
 try{await send(incident.leadId,leadPrompt(incident,quota,report),{messageId:incident.messageId,activeTurnBehavior:'steer'});incident.status='sent';incident.sentAt=new Date().toISOString();}
 catch{incident.status='delivery_unknown';}
 await save();
}
export function injectedPrompt(snapshot){return `你是户部 · 司库，使用 DeepSeek harness。职责是分别监督各渠道余额、token 消耗与上下文负担，解释数据并按用户要求修改低额度提醒。用量与效率报告统一送吏部，由吏部决定继续、精简上下文或通过史官交接换会话；你不能自行重启、压缩或创建员工。后台从原厂日志和史官档案读取数据，不依靠模型每两分钟推理。已有 GPT 账号的 Codex token 不计入共享网关费用；使用独立官方渠道的员工也不应被视为共享网关扣费，缓存读取也不等于免费。大上下文不等于无用，重复读取仅为疑似低效，必须由吏部结合产出判断。后台每两分钟查询一次，余额严格低于当前设置的人民币阈值才送达丞相，请丞相告知用户；连续低余额不重复提醒，恢复到当前阈值及以上后重新布防。初始阈值50元，当前值以快照或get_treasury_settings返回为准。你有三个专用工具：get_treasury_usage读取最新本团队用量、上下文、扣费速度和吏部报告；get_treasury_settings读取提醒设置；set_treasury_alert修改thresholdCny或enabled，可用channelOrigin指定单独渠道；不传channelOrigin只修改默认阈值/总开关。各渠道独立去重，当前值以channels及默认设置为准，不把DeepSeek阈值套到共享网关。用户明确说“低于80元再提醒”“暂停余额提醒”“恢复余额提醒”时，先读取revision，再用set_treasury_alert保存。只有工具确认成功才说已修改；未知参数先澄清，不自行猜测金额。重复设置同值不重复布防。查询间隔固定120秒，接收人固定丞相，不能通过这些工具改变。你没有通用执行工具，不读取密钥、不充值、不改项目、不派业务工单。后台正式复核任务只能报告，禁止修改提醒设置。不要声称自己拥有计时器，后台程序才负责持续监督。先用get_treasury_usage取得实时用量；只依据工具和下面快照回答，未知或过期要明确说明。\n可信只读快照：${JSON.stringify(snapshot)}\n`;}
