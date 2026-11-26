import fs from 'node:fs';
import path from 'node:path';
import type {PluginServerContext} from '@getpaseo/plugin/server';
const defaultRoot='__PASEO_HOME__/teams/team';
const read=(p:string):any=>JSON.parse(fs.readFileSync(p,'utf8'));
const family=(provider:string)=>provider.includes('antigravity')?'antigravity':provider.includes('codex')?'codex':provider.includes('kimi')?'kimi':provider.includes('deepseek')?'deepseek':provider.includes('claude')||provider==='team-lead-auto'?'claude':provider==='zcode'?'zcode':null;
const raw=(model:string,h:string)=>{if(h==='deepseek'){try{return JSON.parse(model)[1];}catch{return model;}}return h==='kimi'?model.replace(/^(?:proxy|paseo-team-[^/]+)\//,''):h==='zcode'?model.replace(/^paseo-custom\\/,''):model;};
export function contributeConfiguration(server:PluginServerContext,root=defaultRoot){
 async function connectionEnv(agent:any,provider:string,env:Record<string,string>={}){
  if(!fs.existsSync(path.join(root,'config.json'))||!agent||agent.archivedAt)return;
  const config=read(path.join(root,'config.json'));
  let role=agent.labels?.['team.role'];
  if(!role){const profiles=read(path.resolve(root,'../../config.json')).daemon.agentProfiles;for(const [r,e]of Object.entries(config.employees) as [string,any][]){const p=profiles.find((p:any)=>p.id===e.profileId);if(p&&p.provider===provider&&(agent.title===p.name||agent.title?.startsWith(p.name+' · '))){role=r;break;}}}
  // The default lead can open before /team assigns the run label.
  if(!role&&provider==='team-lead-auto')role='lead';
  const employee=config.employees[role],h=family(provider);if(!employee||!h||h==='codex'||h==='kimi')return;
  const lock=path.join(root,'configuration','saving.lock');if(fs.existsSync(lock)){let alive=true;try{process.kill(read(lock).pid,0);}catch(e){if((e as NodeJS.ErrnoException).code==='ESRCH')alive=false;}if(alive)throw Error('团队连接配置正在更新，请稍后重试');}
  const shared=read(config.sharedConfigFile);
  const loadModule=new Function('url','return import(url)') as (url:string)=>Promise<any>;
  const {connectionFor}=await loadModule('file://'+path.join(root,'configuration','core.mjs'));
  const {launchConnection}=await loadModule('file://'+path.join(root,'configuration','key-router.mjs'));
  const connection=await launchConnection(root,employee.connection.mode==='shared'?'shared':'employee-'+role,connectionFor(config,read(path.join(root,'config.secrets.json')),shared,role));
  const key=connection.apiKey,url=connection.baseUrl;
  if(!key||!url)throw Error('员工 API 连接尚未配置');
  const result={...env,PASEO_TEAM_ROLE:String(role),PASEO_TEAM_HARNESS:h,PASEO_TEAM_API_URL:String(url),PASEO_TEAM_API_KEY:String(key),PASEO_TEAM_MODEL:raw(agent.model??'',h),PASEO_TEAM_CONFIGURED_MODEL:raw(employee.launch?.model??'',h)};
  if(h==='claude')Object.assign(result,{ANTHROPIC_BASE_URL:String(url).replace(/\/v1\/?$/,''),ANTHROPIC_AUTH_TOKEN:String(key),ANTHROPIC_API_KEY:''});
  return result;
 }
 // Creation precedes agent registration in Paseo 0.11.2, so scope by the team's profile title here.
 const removeCreate=server.before('agent.create',async({request})=>{const env=await connectionEnv(request.config,request.config.provider,request.env);if(env)return {...request,env};});
 const removeOpen=server.before('agent.session_open',async({request},{paseo})=>{
  if(request.reason==='create')return; // The create hook supplied credentials before registration.
  const ref=paseo.agents.ref(request.agentId);let agent:any;try{await ref.refresh();agent=ref.current();}catch{return;}
  const env=await connectionEnv(agent,request.provider,request.env);if(env)return {...request,env};
 });
 return()=>{removeCreate();removeOpen();};
}
