import {renderUsage} from './usage.js';
import {startTeamConfig} from './config.js';
import {NODE_W,NODE_H,routePath,layoutNodes,structuralGroups,messageRoute} from './topology.js';
import {startQuotaPanel} from '/quota.js';
const pinnedRun=new URLSearchParams(location.search).get('run');
const scopedQuery=pinnedRun?'?run='+encodeURIComponent(pinnedRun):'';
const $=id=>document.getElementById(id),NS='http://www.w3.org/2000/svg';
const labels={running:'执行中',idle:'空闲',permission:'待权限',error:'异常',starting:'启动中',initializing:'初始化',unassigned:'未派发',archived:'已归档',unknown:'待核实',verified_done:'已验收',reported_done:'待验收',needs_decision:'待决策',blocked:'阻塞',failed:'失败',pending:'待开始',queued:'待开始',complete:'已结束',awaiting_user_approval:'待你批准',historical_followup:'旧状态待更新'};
let state=null,run=null,selectedId=null,view='graph',stream=null,online=false,initialized=false,motion=!matchMedia('(prefers-reduced-motion: reduce)').matches,seen=new Set(),positions=new Map(),replayTimer=null,structureRoutes=new Map(),graphHeight=820,graphWidth=1400,compactGraph=false,packetTimer=null,executionBottom=960,replacementZone=null;
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=String(text);return n;};
const svg=(tag,attrs={})=>{const n=document.createElementNS(NS,tag);for(const[k,v]of Object.entries(attrs))n.setAttribute(k,String(v));return n;};
const short=(x,n=110)=>String(x??'').replace(/\[([^\]]+)\]\([^)]*\)/g,'$1').replace(/[#*`>]+/g,'').replace(/\s+/g,' ').trim().slice(0,n);
const clock=(t,seconds=true)=>t&&Number.isFinite(Date.parse(t))?new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',...(seconds?{second:'2-digit'}:{})}).format(new Date(t)):'—';
const compactModel=m=>{try{if(m.startsWith('['))m=JSON.parse(m).at(-1);}catch{}return (m||'未指定模型').split('/').at(-1).replace(/^paseo-custom\\/,'').replace(/^claude-/,'Claude ').replace(/^gpt-/,'GPT ').replace(/^deepseek-/,'DeepSeek ').replace(/^kimi-/,'Kimi ');};
const badge=s=>el('span','badge '+s,labels[s]??s);
const name=id=>run?.nodes.find(n=>n.id===id)?.label??'员工';
const showToast=text=>{$('toast').textContent=text;$('toast').classList.remove('hidden');clearTimeout(showToast.timer);showToast.timer=setTimeout(()=>$('toast').classList.add('hidden'),2500);};
function setTheme(t){document.documentElement.dataset.theme=t;localStorage.setItem('team-dashboard-theme',t);$('themeButton').textContent=t==='dark'?'☼':'☾';$('themeButton').setAttribute('aria-label','切换'+(t==='dark'?'浅色':'深色')+'主题');}
setTheme(localStorage.getItem('team-dashboard-theme')??'dark');
$('themeButton').onclick=()=>setTheme(document.documentElement.dataset.theme==='dark'?'light':'dark');
const overview=el('section','view hidden');overview.id='overviewView';
for(const selector of ['.stats','.stage-note','.below-grid'])overview.append(document.querySelector(selector));
$('graphView').after(overview);
const pageNav=el('nav','page-switcher');pageNav.setAttribute('aria-label','看板页面');
for(const [v,t]of [['graph','协作拓扑'],['overview','概览'],['balance','渠道余额'],['tasks','工单'],['activity','活动'],['members','员工'],['usage','Token 与消耗'],['config','配置']]){const b=el('button',v==='graph'?'active':'',t);b.dataset.view=v;pageNav.append(b);}
document.querySelector('.topbar').after(pageNav);
const takeoverBanner=el('div','takeover-banner hidden');takeoverBanner.setAttribute('role','status');pageNav.after(takeoverBanner);
document.querySelector('.header-actions').prepend(document.querySelector('.graph-actions'));
document.addEventListener('click',e=>{const v=e.target.closest('[data-view]')?.dataset.view;if(v)setView(v);});
function setView(v){if(!['graph','overview','balance','tasks','activity','members','usage','config'].includes(v))return;view=v;document.body.dataset.view=v;for(const key of ['graph','overview','balance','tasks','activity','members','usage','config'])$(key+'View').classList.toggle('hidden',key!==v);document.querySelectorAll('.nav-item,[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===v));$('pageTitle').replaceChildren(document.createTextNode(({graph:'协作拓扑',overview:'团队概览',balance:'渠道余额',tasks:'团队工单进度',activity:'消息与活动',members:'团队员工',usage:'Token 与消耗',config:'团队配置'})[v]),el('span','title-dot'));}
function connection(){const good=online&&state?.connection==='connected';$('connection').classList.toggle('online',good);$('connection').querySelector('b').textContent=good?'实时连接':state?'连接中断':'连接中';document.body.classList.toggle('disconnected',!good);$('offlineBanner').classList.toggle('hidden',good||!state);}
function connect(){stream?.close();online=false;connection();stream=new EventSource('/api/events'+scopedQuery);stream.addEventListener('snapshot',e=>{try{online=true;receive(JSON.parse(e.data));}catch{showToast('快照解析失败，等待下一次同步');}});stream.onerror=()=>{online=false;connection();};}
$('reconnectButton').onclick=()=>{location.reload();};
function receive(next){state=next;let wanted=pinnedRun||$('runSelect').value||localStorage.getItem('team-dashboard-run');if(!pinnedRun&&!next.runs.some(r=>r.id===wanted))wanted=next.runs[0]?.id;run=next.runs.find(r=>r.id===wanted)??null;const existing=[...$('runSelect').options].map(o=>o.value).join('|'),newIds=next.runs.map(r=>r.id).join('|');if(existing!==newIds){$('runSelect').replaceChildren(...next.runs.map(r=>{const o=el('option','',r.projectName);o.value=r.id;return o;}));}if(run)$('runSelect').value=run.id;$('runSelect').disabled=!!pinnedRun;connection();render();if(run){for(const e of [...run.events].reverse()){if(initialized&&!seen.has(e.id)&&e.from&&Date.now()-Date.parse(e.at)<30000)packet(e);}seen=new Set(run.events.map(e=>e.id));}initialized=true;}
$('runSelect').onchange=()=>{localStorage.setItem('team-dashboard-run',$('runSelect').value);stopReplay();$('packets').replaceChildren();$('flowStatus').textContent='等待新的已确认通信';selectedId=null;initialized=false;receive(state);};
function render(){const replacements=run?.nodes.filter(n=>n.assignmentStatus==='substitute')??[];takeoverBanner.classList.toggle('hidden',!replacements.length);takeoverBanner.replaceChildren(...replacements.map(n=>{const b=el('button','',n.name+'已接替'+n.roleLabel+' · 原负责人移至被替代区 · 查看原因');b.onclick=()=>selectNode(n.id);return b;}));if(!run){$('loadingState').classList.remove('hidden');$('loadingState').querySelector('strong').textContent=state?.connection==='connected'?'暂无已绑定团队':'正在连接团队';$('projectSubtitle').textContent='等待可用的团队记录';return;}$('loadingState').classList.add('hidden');$('projectSubtitle').textContent=run.projectName+' · '+run.counts.total+' 位员工已接入';$('runningCount').textContent=run.counts.running;$('memberCount').textContent=run.counts.total+' 位已加入 / '+run.counts.configured+' 个岗位';$('verifiedCount').replaceChildren(document.createTextNode(run.progress.verified),el('em','',' / '+run.progress.total));$('verifiedBar').style.width=(run.progress.percent??0)+'%';$('verifiedPercent').textContent=run.progress.percent===null?'无工单':run.progress.percent+'%';$('attentionCount').textContent=(run.pendingApprovals??[]).length;$('attentionHint').textContent='仅丞相提交 · 需要你批准';$('transferCount').textContent=run.events.filter(e=>e.from&&Date.now()-Date.parse(e.at)<600000).length;$('taskNavCount').textContent=run.progress.total;$('graphCount').textContent=run.counts.total+' / '+run.counts.configured+' 员工';$('stageNote').classList.toggle('hidden',!run.attention);$('stageNote').querySelector('p').textContent=run.attention??'';$('historyCount').textContent=run.history?run.history.records.toLocaleString()+' 条记录 · '+(run.history.fresh?'持续归档':'状态待确认'):'未绑定历史档案';$('historyDot').classList.toggle('online',run.history?.fresh&&run.history.connection==='connected');$('sentinelDot').classList.toggle('online',!!run.watchdog?.fresh&&run.watchdog.connection==='connected');$('sentinelStatus').textContent=watchdogText();$('updateTime').textContent='最近同步 '+clock(state.serverTime)+' · 北京时间';$('coverage').textContent=state.coverage+' 待处理工单仅展示丞相当前的权限审批、登记给用户的审批，以及最新完成回复里明确向你提出的批准请求；未来计划、内部决策和旧请求不计入。自然语言识别采取保守规则，最终以丞相原文为准。工单百分比仅为已验收工单数 / 已登记工单总数，不代表剩余工作量。最近发言为员工原文摘录；证据路径由任务板提供，本看板不重新验收。史官、哨兵和户部的模型空闲与后台记录程序在线是不同状态。';renderGraph();renderTasks();renderActivity();renderPending();renderMembers();renderUsage(run.treasury?.usage);renderInspector();}
const watchdogLabels={working:'监测中 · 团队在执行',observing:'监测中 · 空闲计时',cooldown:'已提醒 · 冷却中',notified:'停滞信号已送丞相',limited:'已提醒 · 等待处理',waiting_user:'等待你的回复或批准',paused:'任务暂停 · 提醒暂停',completed:'任务结束 · 提醒关闭',waiting_external:'等待外部依赖',unobserved:'观察数据待恢复',lead_unavailable:'丞相暂不可用',delivery_unknown:'提醒送达待核实',disabled:'未启用'};
function watchdogText(){const w=run?.watchdog;if(!w)return '尚未接入停滞监测';if(!w.fresh||w.connection!=='connected')return '停滞监测暂不可用';return watchdogLabels[w.mode]??'观察中';}
const displayName=n=>n.name===n.label||n.label.startsWith(n.name+' · ')?n.label:n.name+' · '+n.label;
function layout(){compactGraph=$('graphCanvas').clientWidth<850;const computed=layoutNodes(run.nodes,{compact:compactGraph});positions=computed.positions;graphHeight=computed.height;graphWidth=computed.width;executionBottom=computed.executionBottom;replacementZone=computed.replacementZone;}
function focusedRelations(){
 const edges=new Set(),people=new Set(selectedId?[selectedId]:[]);
 if(!selectedId)return {edges,people};
 let id=selectedId,visited=new Set();
 while(id&&!visited.has(id)){visited.add(id);const parent=run.edges.find(e=>e.to===id);if(!parent)break;edges.add(parent.id);people.add(parent.from);id=parent.from;}
 for(const e of run.edges.filter(e=>e.from===selectedId)){edges.add(e.id);people.add(e.to);}
 const selected=run.nodes.find(n=>n.id===selectedId);if(selected?.replacedById)people.add(selected.replacedById);for(const n of run.nodes)if(n.replacedById===selectedId)people.add(n.id);
 return {edges,people};
}
function renderStructure(focus){
 structureRoutes=new Map();const paths=[];
 for(const group of structuralGroups(run.edges,positions,{compact:compactGraph})){
  const sharedActive=!selectedId||group.items.some(e=>focus.edges.has(e.id));
  const add=(points,cls,edge)=>{const p=svg('path',{d:routePath(points),class:'edge '+group.tone+' '+cls+((edge?!focus.edges.has(edge.id):!sharedActive)&&selectedId?' unrelated':'')});if(edge){p.dataset.from=edge.from;p.dataset.to=edge.to;const t=svg('title');t.textContent=name(edge.from)+' → '+name(edge.to)+(edge.kind==='planned'?'：待派发岗位':edge.redirectedByTakeover?'：接替后的派工关系，原生父会话保留':'：分工方向');p.append(t);}paths.push(p);};
  for(const points of group.trunks)add(points,'trunk');
  for(const r of group.routes){structureRoutes.set(r.edge.from+'>'+r.edge.to,r.points);add(r.branch,'branch '+r.edge.kind,r.edge);}
 }
 $('edges').replaceChildren(...paths);
}
function pathBetween(from,to){return routePath(messageRoute(from,to,positions,structureRoutes,{compact:compactGraph}));}
function renderGraph(){
 layout();const zones=$('zones');zones.replaceChildren();
 const areas=compactGraph?[{x:18,y:24,w:204,h:484,title:'监督与保障',sub:'丞相直属',tone:'observe'},{x:258,y:24,w:204,h:484,title:'决策与调度',sub:'定方向 · 派发与验收',tone:'decision'},{x:498,y:24,w:204,h:484,title:'核查与资源',sub:'独立核查 · 实验资源',tone:'review'},{x:24,y:518,w:678,h:executionBottom-538,title:'执行部门',sub:'当前调度按需派发',tone:'execution'}]:[{x:30,y:50,w:300,h:560,title:'监督与保障',sub:'丞相直属 · 进度、额度与记忆',tone:'observe'},{x:520,y:50,w:360,h:560,title:'决策与协调',sub:'丞相定方向，吏部派发与验收',tone:'decision'},{x:1070,y:50,w:300,h:560,title:'核查与资源',sub:'丞相直属 · 双御史与礼部',tone:'review'},{x:30,y:700,w:1340,h:executionBottom-740,title:'执行员工',sub:'由当前调度按需派发',tone:'execution'}];
 if(replacementZone)areas.push(replacementZone);
 for(const z of areas){
  const box=svg('rect',{x:z.x,y:z.y,width:z.w,height:z.h,rx:16,class:'zone-box '+z.tone});zones.append(box);
  const t=svg('text',{x:z.x+22,y:z.y+30,class:'zone-title '+z.tone});t.textContent=z.title;zones.append(t);
  const sub=svg('text',{x:z.x+22+(z.tone==='execution'?110:0),y:z.y+(z.tone==='execution'?30:53),class:'zone-subtitle'});sub.textContent=z.sub;zones.append(sub);
 }
 for(const[x,y,text]of (compactGraph?[[380,305,'派发与验收']]:[[720,315,'任务协调'],[720,650,'按需派发']])){const t=svg('text',{x,y,class:'route-label'});t.textContent=text;zones.append(t);}
 const focus=focusedRelations();renderStructure(focus);
 const focused=document.activeElement?.getAttribute('data-agent-id');
 $('nodes').replaceChildren(...run.nodes.map(n=>{const[x,y]=positions.get(n.id),g=svg('g',{class:'node-shell'+(selectedId===n.id?' selected':'')+(selectedId&&!focus.people.has(n.id)?' unrelated':''),transform:`translate(${x-NODE_W/2},${y-NODE_H/2})`,tabindex:0,role:'button','data-agent-id':n.id,'aria-label':`${displayName(n)}，${labels[n.status]??n.status}，查看详情`});
  const f=svg('foreignObject',{width:NODE_W,height:NODE_H}),card=el('div','node-card '+n.status+' '+(n.assignmentStatus??''));card.dataset.group=n.group;
  const top=el('div','node-top');top.append(el('span','node-icon',n.glyph),el('span','node-label',n.label),el('span','node-status'));
  card.append(top,el('div','node-model',compactModel(n.model)),el('div','node-summary',n.assignmentStatus==='replaced'?'现由 '+name(n.replacedById)+' 负责':n.assignmentStatus==='substitute'?'接替'+n.roleLabel+' · '+(labels[n.status]??n.status):n.status==='unassigned'?'岗位就绪 · 按需派发':n.status==='running'?(n.toolRunning?n.lastTool:'正在执行当前回合'):n.status==='permission'?(n.role==='lead'?'等待你的批准':'权限阻塞 · 内部处理'):n.status==='error'?'异常 · 点击查看原因':n.progress.total?`${n.progress.verified}/${n.progress.total} 工单已验收`:short(n.lastMessage,25)||'空闲 · 等待新任务'));
  f.append(card);const title=svg('title');title.textContent=`${n.title}\n${n.model}\n${labels[n.status]??n.status}${n.replacementReason?'\n接替原因：'+n.replacementReason:''}`;g.append(title,f);
  g.addEventListener('click',()=>selectNode(n.id));g.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();selectNode(n.id);}});return g;
 }));
 $('canvasNote').textContent=selectedId?'已突出相关分工 · 关闭详情恢复全图':'箭头表示当前派工关系 · 被替代会话单独保留';
 if(focused)$('nodes').querySelector(`[data-agent-id="${CSS.escape(focused)}"]`)?.focus({preventScroll:true});
 $('graph').setAttribute('viewBox',`0 0 ${graphWidth} ${graphHeight}`);
}
function selectNode(id){selectedId=id;if(view!=='graph')setView('graph');renderGraph();renderInspector();}
$('closeInspector').onclick=()=>{selectedId=null;renderGraph();renderInspector();};
function renderInspector(){const n=run?.nodes.find(n=>n.id===selectedId);$('inspector').classList.toggle('hidden',!n);if(!n)return;const c=$('inspectorContent'),frag=document.createDocumentFragment();frag.append(el('div','detail-icon',n.glyph),el('h3','',displayName(n)),el('p','detail-model',n.model||'按 profile 默认模型'),badge(n.status));const section=(heading,text,meta)=>{const s=el('div','detail-section');s.append(el('h4','',heading),el('p','',text));if(meta)s.append(el('p','detail-meta',meta));frag.append(s);return s;};if(n.assignmentStatus==='substitute'){section('当前岗位',n.roleLabel+'，由'+n.name+'接替。','接替时间 '+clock(n.takeoverAt));section('接替原因',n.replacementReason);section('原负责人',name(n.replacesId)+'；已移入被替代区，历史会话保留。');}if(n.assignmentStatus==='replaced'){section('已退出当前岗位',n.roleLabel+'，当前负责人：'+name(n.replacedById),'接替时间 '+clock(n.takeoverAt));section('接替原因',n.replacementReason);section('原会话状态',labels[n.status]??n.status,'被替代只表示职责已转交，不代表会话被删除或强制停止。');}if(n.parentId&&run.edges.some(e=>e.to===n.id&&e.redirectedByTakeover))section('当前派工关系',name(run.edges.find(e=>e.to===n.id).from)+' 负责协调；原生父会话仍为 '+n.parentId);if(n.role==='treasury'&&run.treasury){const t=run.treasury,threshold=Number(t.thresholdCny??50).toFixed(2);section('余额监督',!t.fresh||t.status!=='running'?'后台状态待核实':t.enabled===false?'余额提醒已暂停':'后台正在监测','每 2 分钟查询 · 低于 ¥'+threshold+' 通知丞相');section('通知规则','同一低余额阶段只提醒一次；恢复到 ¥'+threshold+' 及以上后重新布防。由丞相在会话中转告你，不自动停止项目。');if(t.usage?.run){section('Token 与上下文',t.usage.run.agents.length+' 位员工用量已接入；效率信号统一交吏部决定。','看板 → Token 与消耗');}section('修改提醒','直接对户部说：低于80元再提醒；也可以暂停或恢复余额提醒。','设置保存后自动生效；查询频率仍为两分钟。');if(t.quota?.checkedAt)section('最近查询',t.quota.status==='ok'?'剩余 ¥'+t.quota.remaining.toFixed(2):'数据不可用或已过期',clock(t.quota.checkedAt));}if(n.role==='resources'){section('实验资源管理','按需登记与核查本项目 API、SSH、GitHub 仓库和数据位置。','DeepSeek Harness · 默认空闲，不定时调用模型');section('资源文件','在 Paseo 右侧部门进度中点击「礼部 · 资源」信息卡片，即可打开 TXT 文件，按自然语言编辑和保存，礼部负责理解。','资源文件单独存放；会话与看板只使用脱敏索引。');}if(n.role==='sentinel'&&run.watchdog){const w=run.watchdog;section('后台停滞监督',watchdogText(), '全员空闲 '+Math.floor((w.idleMs??0)/60000)+' 分钟 / 阈值 '+Math.floor((w.config?.idleMs??300000)/60000)+' 分钟');section('提醒规则','无员工执行且任务未结束时，通知丞相核查。用户审批、明确暂停与完结时不催办；同次停滞最多提醒两次。',w.reason);if(w.lastSignal)section('最近停滞信号',w.lastSignal.status==='sent'?'已通知丞相': '投递状态待核实',clock(w.lastSignal.at));}if(n.status==='unassigned')section('待派发','这个岗位已配置，目前还没有加入本次项目的会话。');else{section(n.liveText?'当前输出 · 片段':'最近发言 · 员工自述',n.lastMessage||'当前窗口暂无可展示的发言。','最近活动 '+clock(n.lastActivityAt)+(n.historyError?' · 最近历史读取未完成':''));if(n.toolRunning)section('正在使用工具',n.lastTool);if(n.error)section('异常信息',n.error);if(n.todos?.length){const s=section('最近计划','');for(const t of n.todos){const row=el('div','detail-todo');row.append(el('span','',t.completed?'✓':'○'),el('span','',t.text));s.append(row);}}if(n.taskIds.length){const s=section('相关工单',`${n.progress.verified} / ${n.progress.total} 已验收`);for(const t of run.tasks.filter(t=>n.taskIds.includes(t.id)).slice(-8)){const row=el('div','detail-task');row.append(el('strong','',t.id),badge(t.status));s.append(row);}}section('会话标识',n.id,'工作区内的真实 agent ID');}c.replaceChildren(frag);}
function eventRow(e,compact=false){const row=el('div','activity-row'+(e.from?' transfer':'')+(e.kind==='error'?' error':'')),body=el('div','activity-body'),title=el('div','activity-title');row.append(el('span','activity-symbol',e.from?'⇄':e.kind==='tool'?'⌁':e.kind==='error'?'!':'◌'));title.append(el('b','',e.from?name(e.from)+' → '+name(e.to):name(e.agentId)),el('span','',e.label));if(e.synthetic)title.append(el('span','badge','接入测试'));body.append(title,el('p','',e.summary||'没有额外文字'));if(!compact)body.append(el('div','event-source',e.source??'原始记录'));row.append(body,el('time','',clock(e.at,false)));return row;}
function renderActivity(){const filtered=run.events.filter(e=>{const f=$('activityFilter').value;return f==='transfer'?!!e.from:f==='error'?e.kind==='error':true;});$('activityList').replaceChildren(...(filtered.length?filtered.map(e=>eventRow(e)):[el('div','empty-message','当前筛选下没有可展示的活动')]));const recent=run.events.filter(e=>e.kind!=='tool').slice(0,5);$('recentActivity').replaceChildren(...(recent.length?recent.map(e=>eventRow(e,true)):[el('div','empty-message','等待新的团队活动')]));}
function approvalCard(a){
 const row=el('article','approval-card'),head=el('div','task-top');head.append(el('h3','',a.title),badge('awaiting_user_approval'));
 row.append(head,el('p','approval-owner','负责人：'+a.ownerLabel+' · 批准人：你'),el('p','approval-reason',a.reason),el('p','event-source',a.source+(a.requestedAt?' · '+clock(a.requestedAt,false):'')));
 if(a.context){const d=el('details');d.append(el('summary','','查看丞相完整请求'),el('p','approval-context',a.context));row.append(d);}
 const b=el('button','text-button','查看丞相详情 ↗');b.onclick=()=>selectNode(a.ownerId);row.append(b,el('p','detail-meta','请在 Paseo 丞相会话中回复；看板不会代你批准。'));return row;
}
function renderTasks(){
 const opened=new Set([...$('taskList').querySelectorAll('details[open]')].map(d=>d.dataset.taskId)),f=$('taskFilter').value;
 if(f==='approval'){const approvals=run.pendingApprovals??[];$('taskList').replaceChildren(...(approvals.length?approvals.map(approvalCard):[el('div','empty-message','当前没有丞相提交、需要你批准的事项')]));return;}
 const items=run.tasks.filter(t=>f==='all'||f==='internal'&&!t.requiresUserApproval&&['needs_decision','blocked','failed','unknown'].includes(t.status)||f==='verified_done'&&t.status==='verified_done'||f==='open'&&t.status!=='verified_done').sort((a,b)=>(a.status==='verified_done')-(b.status==='verified_done')||(b.updatedAt??'').localeCompare(a.updatedAt??''));
 $('taskList').replaceChildren(...(items.length?items.map(t=>{
  const row=el('article','task-row'),top=el('div','task-top');top.append(el('h3','',t.id),badge(t.followUp?'historical_followup':t.status),el('span','task-role',clock(t.updatedAt,false)));
  row.append(top,el('p','task-ownership','负责人：'+(t.ownerLabel??'未登记')+(t.workerLabel?' · 执行：'+t.workerLabel:'')+(t.decisionOwner?' · 内部决策：'+t.decisionOwner:'')));
  if(t.followUp){const box=el('div','task-followup');box.append(el('strong','','后续核查'),el('p','',t.followUp.summary),el('small','','原工单状态：'+(labels[t.status]??t.status)+' · 归档核查 '+clock(t.followUp.checkedAt,false)));const proof=el('details');proof.dataset.taskId=t.id+':followup';proof.open=opened.has(proof.dataset.taskId);proof.append(el('summary','',(t.followUp.evidence??[]).length+' 条归档依据'));for(const e of t.followUp.evidence??[])proof.append(el('p','event-source',e.agent+' · '+clock(e.at,false)+' · 史官记录 #'+e.recordId+'：'+e.excerpt));box.append(proof);row.append(box);}
  row.append(el('p','',(t.followUp?'原记录原因：':'')+(t.reason||t.summary||'任务板未登记具体原因，请由负责人核对。')));
  if(t.decisionPoints?.length&&!t.followUp)row.append(el('p','task-decisions','内部待决事项：'+t.decisionPoints.join('；')));
  if(t.status!=='verified_done')row.append(el('p','task-routing',t.requiresUserApproval?'丞相已提交给你批准':'代理内部处理，不计入你的待处理工单'));
  if(t.evidence.length){const d=el('details');d.dataset.taskId=t.id;d.open=opened.has(t.id);d.append(el('summary','',t.evidence.length+' 份证据引用'));for(const p of t.evidence){const b=el('button','evidence-path',p);b.title='复制证据路径';b.onclick=()=>navigator.clipboard.writeText(p).then(()=>showToast('已复制证据路径')).catch(()=>showToast('请选中文字复制'));d.append(b);}row.append(d);}return row;
 }):[el('div','empty-message','当前筛选下没有工单')]));
}
function renderPending(){const approvals=run.pendingApprovals??[];$('pendingTasks').replaceChildren(...(approvals.length?approvals.map(approvalCard):[el('div','approval-empty','当前没有需要你批准的事项'),el('p','approval-empty-hint','内部决策、阻塞和旧工单由丞相、吏部及员工处理，可在“工单进度”中查看。')]));}
function renderMembers(){$('membersList').replaceChildren(...run.nodes.map(n=>{const b=el('button','member-card'),head=el('div','member-head');head.append(el('span','',n.glyph),el('b','',displayName(n)),badge(n.status));b.append(head,el('p','',short(n.lastMessage,150)||'暂无最近发言'),el('small','',compactModel(n.model)));b.onclick=()=>selectNode(n.id);return b;}));}
$('taskFilter').onchange=renderTasks;$('approvalTasksButton').onclick=()=>{$('taskFilter').value='approval';setView('tasks');renderTasks();};$('approvalStat').onclick=()=>{$('taskFilter').value='approval';setView('tasks');renderTasks();};$('activityFilter').onchange=renderActivity;$('coverageButton').onclick=()=>$('coverage').classList.toggle('hidden');
$('exportButton').onclick=()=>{if(!run)return;const data={exportedAt:new Date().toISOString(),readOnly:true,coverage:state.coverage,run};const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'})),a=el('a');a.href=url;a.download='团队快照-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
function packet(e,replay=false){
 if(!motion||(!replay&&(!online||state?.connection!=='connected'||replayTimer))||!positions.has(e.from)||!positions.has(e.to))return;
 clearTimeout(packetTimer);$('packets').replaceChildren();
 const d=pathBetween(e.from,e.to),g=svg('g'),color=e.kind==='debate'?'var(--amber)':e.kind==='report'?'var(--accent)':'var(--green)',p=svg('path',{d,class:'packet-path','marker-end':'url(#packetArrow)'});
 p.style.stroke=color;p.style.color=color;const dot=svg('circle',{r:5,class:'packet-dot'});dot.style.fill=color;
 const move=svg('animateMotion',{dur:'2.2s',repeatCount:1,path:d,fill:'freeze'});dot.append(move);g.append(p,dot);$('packets').append(g);move.beginElement?.();
 $('flowStatus').classList.add('active');$('flowStatus').textContent=(replay?'回放':'通信')+' · '+name(e.from)+' → '+name(e.to)+' · '+e.label+' · '+clock(e.at,false);
 packetTimer=setTimeout(()=>{g.remove();$('flowStatus').classList.remove('active');},2600);
}
$('motionButton').onclick=()=>{motion=!motion;document.body.classList.toggle('motion-off',!motion);$('motionButton').textContent=motion?'Ⅱ':'▷';$('motionButton').setAttribute('aria-label',motion?'暂停动画':'开启动画');if(!motion){stopReplay();$('packets').replaceChildren();$('flowStatus').classList.remove('active');}};
function stopReplay(){clearInterval(replayTimer);replayTimer=null;$('replayIndicator').classList.add('hidden');$('replayButton').textContent='↻ 回放通信';}
$('replayButton').onclick=()=>{
 if(replayTimer){stopReplay();$('packets').replaceChildren();$('flowStatus').classList.remove('active');return;}
 const events=run?.events.filter(e=>e.from&&positions.has(e.from)&&positions.has(e.to)).slice(0,10).reverse()??[];
 if(!events.length){showToast('近期没有已识别的通信记录');return;}if(!motion){showToast('请先开启动画');return;}
 selectedId=null;renderGraph();renderInspector();$('replayIndicator').classList.remove('hidden');$('replayButton').textContent='■ 停止回放';let i=0;
 const play=()=>{if(i>=events.length){stopReplay();return;}const e=events[i++];$('replayIndicator').textContent='历史通信回放 · '+i+' / '+events.length;packet(e,true);};
 replayTimer=setInterval(play,2800);play();
};
let resizeFrame;new ResizeObserver(()=>{if(!run||view!=='graph')return;cancelAnimationFrame(resizeFrame);resizeFrame=requestAnimationFrame(()=>{const next=$('graphCanvas').clientWidth<850;if(next!==compactGraph){stopReplay();$('packets').replaceChildren();renderGraph();}});}).observe($('graphCanvas'));
startTeamConfig();
setView('graph');
window.addEventListener('keydown',e=>{if(e.key==='Escape'){$('closeInspector').click();}});document.body.classList.toggle('motion-off',!motion);connect();

startQuotaPanel();
