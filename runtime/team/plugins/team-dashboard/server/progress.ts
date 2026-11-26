import fs from 'node:fs';
import type {Progress} from '../shared/progress.ts';
const root='__PASEO_HOME__/teams/team/dashboard';
import {readBindings,bindingFor} from './bindings.ts';
interface Binding {sourceWorkspaceId:string;dashboardWorkspaceId:string;runId:string}
export const targetWorkspaces=()=>{const bindings=readBindings();return {workspaceIds:[...new Set(bindings.flatMap(b=>[b.sourceWorkspaceId,b.dashboardWorkspaceId]))],bindings};};
let cached:{at:number,value:any}|null=null,inflight:Promise<any>|null=null;
async function snapshot(){
 if(cached&&Date.now()-cached.at<2000)return cached.value;
 if(inflight)return inflight;
 inflight=(async()=>{const secret=fs.readFileSync(root+'/session.key','utf8').trim();
  const settings=JSON.parse(fs.readFileSync(root+'/settings.json','utf8'));
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),4000);
  try{const response=await fetch('http://127.0.0.1:'+settings.port+'/api/state',{headers:{Cookie:'team_dashboard='+secret},signal:controller.signal,redirect:'error'});
   if(!response.ok)throw Error('团队看板暂时不可用');const value=await response.json();cached={at:Date.now(),value};return value;
  }finally{clearTimeout(timer);}
 })();try{return await inflight;}catch{throw Error('部门进度暂时无法同步，请稍后重试');}finally{inflight=null;}
}
const text=(s:unknown,max=220)=>String(s??'').replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/(?:^|\n)#{1,6}\s*/g,'').replace(/[*`]/g,'').replace(/\|[-: |]+\|/g,' ').replace(/\|/g,' · ').replace(/^\s*-{3,}\s*/,'').replace(/\s+/g,' ').trim().slice(0,max);
const settled=new Set(['verified_done','done','cancelled','canceled','superseded']);
export function projectProgress(data:any,b:Binding):Progress{
 const run=data.runs?.find((r:any)=>r.id===b.runId&&r.workspaceId===b.sourceWorkspaceId);if(!run)throw Error('尚未找到当前项目的团队记录');
 return {projectName:run.projectName,sourceWorkspaceId:b.sourceWorkspaceId,dashboardWorkspaceId:b.dashboardWorkspaceId,serverTime:data.serverTime,connected:data.connection==='connected',running:run.counts.running,verified:run.progress.verified,total:run.progress.total,departments:run.nodes.map((n:any)=>{
  const current=(run.tasks??[]).filter((t:any)=>n.taskIds?.includes(t.id)&&!settled.has(t.status)).sort((a:any,b:any)=>(b.updatedAt??'').localeCompare(a.updatedAt??''))[0];
  let summary=(n.status==='error'?n.error:null)||((n.status==='running'&&n.toolRunning)?'正在使用：'+n.lastTool:n.lastMessage)||'暂无进展摘录';
  if(n.status==='unassigned')summary='岗位已配置，尚未派发本次项目任务';
  if(n.role==='treasury'&&run.treasury){const t=run.treasury;summary=(t.enabled===false?'余额提醒已暂停':t.fresh?'后台每2分钟监测':'后台状态待核实')+' · 提醒阈值 ¥'+(t.thresholdCny??50);if(t.quota?.status==='ok')summary+=' · 最近余额 ¥'+t.quota.remaining.toFixed(2);}
  if(n.role==='resources'&&!n.liveText&&!n.lastMessage)summary='按需管理实验 API、SSH、仓库与数据 · 凭据独立存储';
  if(n.role==='historian'&&run.history)summary=(run.history.fresh?'持续归档':'归档状态待核实')+' · '+run.history.records+' 条历史记录';
  if(n.role==='sentinel'&&run.watchdog){const labels:Record<string,string>={working:'团队在执行',observing:'正在监测空闲时长',paused:'项目暂停，停滞提醒暂停',completed:'任务已结束',cooldown:'已提醒，等待处理',waiting_user:'等待用户处理',disabled:'未启用'};summary=(run.watchdog.fresh?'后台监督在线':'后台状态待核实')+' · '+(labels[run.watchdog.mode]??'监测中');}
  if(n.assignmentStatus==='substitute')summary='接替'+n.roleLabel+' · '+summary;
  if(n.assignmentStatus==='replaced')summary='当前负责人：'+(run.nodes.find((a:any)=>a.id===n.replacedById)?.label??'待核实')+' · 原因：'+n.replacementReason;
  return {...(n.role==='resources'?{resourceFile:'__PASEO_HOME__/teams/team/resources/private/'+b.runId+'.resources.txt'}:{}),id:n.id,role:n.role,label:n.label,group:n.group==='coordination'?'decision':n.group,status:n.status,summary:text(summary),activityAt:n.lastActivityAt??null,currentTask:current?text(current.id,90):null,verified:n.progress?.verified??0,total:n.progress?.total??0};
 })};
}
export async function readProgress({workspaceId}:{workspaceId:string}){const b=bindingFor(workspaceId);if(!b)throw Error('当前工作区未绑定团队进度');return projectProgress(await snapshot(),b);}
