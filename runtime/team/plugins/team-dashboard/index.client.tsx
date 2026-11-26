import type {PluginClientContext,PluginButtonRegistration,PluginWorkspacePanelProps} from '@getpaseo/plugin/client';
import {useEffect} from 'react';
import {DepartmentProgress} from './client/progress.tsx';
import {targets,type Binding} from './shared/progress.ts';
import {opened,markOpened} from './client/web.ts';
import {nextAutomaticStep} from './client/automatic.ts';
export default function contribute(client:PluginClientContext){
 let bindings:Binding[]=[],disposed=false,timer:ReturnType<typeof setTimeout>;
 const buttons=new Map<string,PluginButtonRegistration>();
 const opening=new Set<string>();
 const lookup=(workspaceId:string)=>[...bindings].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).find(b=>b.sourceWorkspaceId===workspaceId||b.dashboardWorkspaceId===workspaceId);
 function ProgressPanel(props:PluginWorkspacePanelProps){
  useEffect(()=>{
   const b=lookup(props.workspaceId);if(!b)return;
   const step=nextAutomaticStep(b,props.workspaceId,s=>opened(b.dashboardWorkspaceId,b.runId,s));if(!step)return;
   let cancelled=false;let retry:ReturnType<typeof setTimeout>;
   const setup=()=>{if(cancelled||disposed)return;try{
    if(step==='board')client.openPanel('department-progress',{workspaceId:b.dashboardWorkspaceId,location:'explorer'});
    else {if(props.navigation?.openBrowser)props.navigation.openBrowser({url:b.url,workspaceId:b.dashboardWorkspaceId,serverId:props.host.id});markOpened(b.dashboardWorkspaceId,b.runId,'complete');}
   }catch{retry=setTimeout(setup,1500);}};
   setup();return()=>{cancelled=true;clearTimeout(retry);};
  },[props.workspaceId,props.host.id,props.navigation]);
  return <DepartmentProgress {...props}/>;
 }
 const remove=client.addWorkspacePanel({id:'department-progress',title:'部门进度',icon:'ListChecks',context:'workspace',locations:['explorer'],Component:ProgressPanel});
 const command=client.addCommandCenterItem({id:'open-department-progress',title:'打开部门进度侧栏',icon:'ListChecks',context:'workspace',keywords:['team','部门','进度','侧栏'],onSelect:({openPanel})=>openPanel('department-progress',{location:'explorer'})});
 const refresh=async()=>{try{
  const next=await client.rpc(targets,{});if(disposed)return;bindings=next.bindings;
  for(const [id,b]of buttons)if(!next.workspaceIds.includes(id)){b.remove();buttons.delete(id);}
  for(const workspaceId of next.workspaceIds)if(!buttons.has(workspaceId))buttons.set(workspaceId,client.addHeaderButton({id:'progress-'+workspaceId.replace(/[^a-z0-9-]/g,'-'),workspaceId,button:{title:'部门进度',label:'部门进度',icon:'ListChecks',behavior:{kind:'action',onPress:()=>client.openPanel('department-progress',{workspaceId,location:'explorer'})}}}));
  // One automatic activation per run and client lifetime; progress mounting persists completion.
  for(const b of bindings)if(b.autoOpen&&!opening.has(b.runId)){
   if(opened(b.dashboardWorkspaceId,b.runId,'complete')){opening.add(b.runId);continue;}
   try{client.openPanel('department-progress',{workspaceId:b.sourceWorkspaceId,location:'explorer'});opening.add(b.runId);}catch{/* Workspace subscription may arrive after registry; retry next poll. */}
  }
 }catch(error){if(!disposed)console.error('team dashboard targets not yet available',String(error));}finally{if(!disposed)timer=setTimeout(refresh,3000);}};
 void refresh();
 return()=>{disposed=true;clearTimeout(timer);for(const b of buttons.values())b.remove();command();remove();};
}
