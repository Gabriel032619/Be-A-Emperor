import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import type {PluginHandlerContext} from '@getpaseo/plugin/server';
type PaseoApi=PluginHandlerContext['paseo'];
import type {Binding} from '../shared/progress.ts';
export const teamRoot='__PASEO_HOME__/teams/team';
const read=(p:string)=>{try{return JSON.parse(fs.readFileSync(p,'utf8'));}catch(e:any){if(e.code==='ENOENT')return null;throw e;}};
function save(p:string,value:unknown){fs.mkdirSync(path.dirname(p),{recursive:true});const tmp=p+'.tmp';fs.writeFileSync(tmp,JSON.stringify(value,null,2)+'\n',{mode:0o600});fs.renameSync(tmp,p);}
export function readBindings(root=teamRoot):Binding[]{
 const saved=read(path.join(root,'dashboard/view-bindings.json'));
 if(saved)return saved.bindings;
 const old=read(path.join(root,'dashboard/view-binding.json'));
 return old?[{...old,leadAgentId:'',autoOpen:false,createdAt:'1970-01-01T00:00:00Z'}]:[];
}
export function bindingFor(workspaceId:string,bindings=readBindings()){
 return [...bindings].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).find(b=>b.sourceWorkspaceId===workspaceId||b.dashboardWorkspaceId===workspaceId);
}
export class BindingService{
 private busy:Promise<void>|null=null; private stopped=false;
 private api:PaseoApi;private root:string;
 constructor(api:PaseoApi,root=teamRoot){this.api=api;this.root=root;}
 sync(){if(this.busy)return this.busy;this.busy=this.reconcile().finally(()=>{this.busy=null;});return this.busy;}
 stop(){this.stopped=true;}
 private async reconcile(){
  const registry=path.join(this.root,'dashboard/view-bindings.json');
  let bindings=readBindings(this.root);
  const discoverAfter=read(registry)?.discoverAfter??new Date().toISOString();
  if(!read(registry)?.discoverAfter)save(registry,{version:1,discoverAfter,bindings});
  const runs=path.join(this.root,'runs');if(!fs.existsSync(runs))return;
  for(const dir of fs.readdirSync(runs,{withFileTypes:true})){
   if(this.stopped)return;if(!dir.isDirectory())continue;
   let run:any;try{run=read(path.join(runs,dir.name,'state.json'));}catch{continue;}
   if(!run?.run_id||!run.workspace||!run.project||!run.agents?.lead?.agentId)continue;
   if(bindings.some(b=>b.runId===run.run_id))continue;
   if(['verified_done','done','completed','complete','cancelled','canceled','archived'].includes(run.status)&&(!run.createdAt||Date.parse(run.createdAt)<Date.parse(discoverAfter)))continue;
   try{
    const source=await this.api.workspaces.ref(run.workspace).refresh();
    if(!source||source.workspaceDirectory!==run.project)continue;
    const identity=createHash('sha256').update('team-dashboard:'+run.run_id+':'+run.workspace).digest('hex');
    const workspaceId='wks_'+identity.slice(0,16);
    const existing=await this.api.workspaces.ref(workspaceId).refresh();
    if(this.stopped)return;
    const board=existing?this.api.workspaces.ref(existing):await this.api.workspaces.create({workspaceId,idempotencyKey:'team-dashboard-'+identity,title:'团队看板',source:{kind:'directory',path:run.project,projectId:source.projectId}});
    if(board.directory!==run.project||board.projectId!==source.projectId)throw Error('dashboard workspace identity mismatch');
    const port=read(path.join(this.root,'dashboard/settings.json'))?.port??43127;
    if(!Number.isInteger(port)||port<1||port>65535)throw Error('invalid dashboard port');
    const b:Binding={runId:run.run_id,projectId:source.projectId,sourceWorkspaceId:source.id,dashboardWorkspaceId:board.id,leadAgentId:run.agents.lead.agentId,url:'http://127.0.0.1:'+port+'/?run='+encodeURIComponent(run.run_id),autoOpen:true,createdAt:new Date().toISOString()};
    bindings=readBindings(this.root);if(bindings.some(item=>item.runId===b.runId))continue;
    bindings=[...bindings,b];save(registry,{version:1,discoverAfter,bindings});
    console.log('team dashboard bound',b.runId,b.dashboardWorkspaceId);
   }catch{console.error('team dashboard binding pending; will retry',run.run_id);}
  }
 }
}
export function startBindings(api:PaseoApi){const service=new BindingService(api);const tick=()=>void service.sync().catch(()=>console.error('team dashboard registry unavailable'));tick();const timer=setInterval(tick,3000);return()=>{clearInterval(timer);service.stop();};}
