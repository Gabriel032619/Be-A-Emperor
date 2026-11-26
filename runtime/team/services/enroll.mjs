import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {execFileSync} from 'node:child_process';
import {readBoard,assertBinding,assertAgent,serviceKinds} from './scope.mjs';
const read=p=>{try{return JSON.parse(fs.readFileSync(p,'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}};
export function uuid(s){const b=crypto.createHash('sha256').update(s).digest().subarray(0,16);b[6]=(b[6]&15)|80;b[8]=(b[8]&63)|128;const h=b.toString('hex');return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;}
const copyProfile=p=>Object.fromEntries(['id','name','provider','model','modeId','thinkingOptionId','featureValues'].filter(k=>p[k]!==undefined).map(k=>[k,p[k]]));
function store(root,payload){return JSON.parse(execFileSync('__PYTHON_BIN__',[path.join(root,'services/store.py'),root],{input:JSON.stringify(payload),encoding:'utf8',timeout:15000}));}
export async function ensureServices(api,root,runId,roles=['historian','sentinel','resources']){
 if(roles.some(r=>!['historian','sentinel','resources'].includes(r)))throw Error('unsupported enrollment role');
 const s=readBoard(root,runId),leadRef=api.agents.ref(s.agents.lead.agentId);await leadRef.refresh();const lead=leadRef.current();
 if(!lead||lead.archivedAt||lead.workspaceId!==s.workspace||lead.cwd!==s.project||lead.labels?.['paseo.parent-agent-id'])throw Error('lead unavailable or scope mismatch');
 const actor=process.env.PASEO_AGENT_ID;if(actor&&actor!==lead.id)throw Error('only lead/local maintenance may bind service');
 const profiles=read(path.resolve(root,'../../config.json')).daemon.agentProfiles;
 const roleBindings=read(path.join(root,'role-bindings.json'))?.roles??{},result={};
 for(const role of roles){
  const kind=serviceKinds[role],rows=read(path.join(root,kind,'bindings.json'))?.bindings??[],old=rows.find(b=>b.runId===runId);
  const legacy=read(path.join(root,kind,'agent.json'));
  // A legacy singleton can only migrate when every original scope field agrees.
  const legacyId=legacy?.workspaceId===s.workspace&&legacy?.parent===lead.id?legacy.id:null;
  const agentId=old?.agentId??s.agents[role]?.agentId??legacyId??uuid('team-service:'+role+':'+runId);
  const b={runId,leadId:lead.id,workspaceId:s.workspace,cwd:s.project,stateFile:path.join(root,'runs',runId,'state.json'),agentId};
  if(old)assertBinding({...old,agentId:old.agentId??agentId},s);
  const ref=api.agents.ref(agentId);await ref.refresh();let a=ref.current();
  if(a)assertAgent(a,b,role);
  const profileId=roleBindings[role]?.profileId??(role==='historian'?'team-historian':role==='resources'?'team-resources':null);
  const candidates=profiles.filter(p=>profileId?p.id===profileId:p.provider==='team-sentinel-deepseek');
  if(candidates.length!==1)throw Error('missing or ambiguous current service profile: '+role);
  const profile=copyProfile(candidates[0]);
  store(root,{action:'reserve',role,binding:b});
  if(!a){
   const config={provider:profile.provider+(profile.model?'/'+profile.model:'')};
   for(const k of ['modeId','thinkingOptionId','featureValues'])if(profile[k]!==undefined)config[k]=profile[k];
   const child=await api.workspaces.ref(b.workspaceId).agents.create({agentId,idempotencyKey:'team-service:'+role+':'+runId,parent:lead.id,title:profile.name+' · '+path.basename(s.project),config,labels:{'team.run':runId,'team.role':role,'team.service':'true'}});
   a=child.current();assertAgent(a,b,role);
  }
  store(root,{action:'register',role,binding:b,agent:a,profile,at:new Date().toISOString()});
  result[role]={agentId,runId,workspaceId:b.workspaceId,parent:b.leadId,provider:a.provider,model:a.model,status:a.status};
 }
 return result;
}
export function eligibleRuns(root){
 const config=read(path.join(root,'services/config.json'));
 return fs.readdirSync(path.join(root,'runs')).filter(id=>{
  const s=read(path.join(root,'runs',id,'state.json'));if(!s?.agents?.lead?.agentId||!s.workspace)return false;
  return config.runs.includes(id)||(config.autoEnrollNewRuns&&Date.parse(s.createdAt)>=Date.parse(config.installedAt)&&!/(?:test|smoke|fixture)/i.test(id));
 });
}
