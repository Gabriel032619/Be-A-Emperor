import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import {readSettings,channelPolicy} from '../treasury/settings.mjs';
import {REFRESH_MS} from './quota.mjs';
import {family,rawModel,HARNESSES,connectionFor} from '../configuration/core.mjs';
import {sharedConnection,activeConnection} from '../configuration/failover.mjs';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const finite=n=>typeof n==='number'&&Number.isFinite(n);
export function tokenQuota(body){
 const d=body?.data??body;if(body?.success===false||!d)throw Error('invalid quota');
 if(d.unlimited_quota===true)return {unlimited:true,remaining:null,remainingPercent:null,currency:null};
 const remaining=d.total_available??d.remain_quota,used=d.total_used??d.used_quota;
 const total=finite(d.total_granted)?d.total_granted:finite(remaining)&&finite(used)?remaining+used:null;
 if(!finite(remaining)||!finite(total)||total<=0)throw Error('quota unit unavailable');
 // New API installations choose their own currency/unit. A ratio is safe;
 // raw token quota is never presented as yuan or dollars.
 return {unlimited:false,remaining:null,currency:null,remainingPercent:Math.max(0,Math.min(100,remaining/total*100)),periodLabel:'当前 Key 已配置额度',settledUsage:null};
}
export function deepseekQuota(body){
 if(typeof body?.is_available!=='boolean'||!Array.isArray(body.balance_infos))throw Error('invalid DeepSeek balance');
 const rows=body.balance_infos.filter(b=>['CNY','USD'].includes(b.currency));
 const row=rows.find(b=>b.currency==='CNY')??rows.find(b=>b.currency==='USD');
 if(!row||typeof row.total_balance!=='string'||!/^[-]?\d+(?:\.\d+)?$/.test(row.total_balance)||!Number.isFinite(Number(row.total_balance)))throw Error('invalid DeepSeek balance');
 return {currency:{type:row.currency,symbol:row.currency==='CNY'?'¥':'$'},remaining:Number(row.total_balance),remainingPercent:null,unlimited:false,periodLabel:'DeepSeek 官方账户余额',accountAvailable:body.is_available};
}
export function accountQuota(p){
 if(!p||p.status!=='available')return {status:'unavailable',stale:true,error:{message:'账号额度暂不可查询'}};
 const windows=(p.windows??[]).filter(w=>finite(w.remainingPct)).map(w=>({label:w.label==='Weekly'?'每周额度':w.label,remainingPercent:w.remainingPct,resetsAt:w.resetsAt??null}));
 const primary=windows[0];return {status:primary?'ok':'unavailable',stale:!primary,currency:null,remaining:null,unlimited:false,remainingPercent:primary?.remainingPercent??null,windows,periodLabel:primary?.label??'订阅额度',error:primary?null:{message:'账号未返回可用额度窗口'}};
}
export function createChannelQuotaReader({root,client,sharedReader,getRoster=()=>[],getProfiles=()=>[],fetchImpl=fetch,now=Date.now}={}){
 let cache=null,pending=null,last=-Infinity,revision=null;const successes=new Map();
 function settings(){const home=path.join(root,'treasury');return fs.existsSync(path.join(home,'settings.json'))||fs.existsSync(path.join(home,'config.json'))?readSettings(home):{thresholdCny:50,enabled:true,channels:{}};}
 function sources(){const config=read(path.join(root,'config.json')),secrets=read(path.join(root,'config.secrets.json')),shared=read(config.sharedConfigFile),names=read(path.join(root,'role-names.json')).roles,groups=new Map();let account;
  for(const [role,e]of Object.entries(config.employees)){
   const launch=getProfiles().find(p=>p.id===e.profileId)??e.launch,name=names[role]?.name??(role==='brick'?'砖':role),live=getRoster().find(a=>a.role===role&&!a.id?.startsWith('role:')),provider=live?.provider??launch?.provider??'',nativeModel=live?.model??launch?.model??'';let harness='',configuredHarness='';try{harness=family(provider);configuredHarness=family(launch?.provider??provider);}catch{}
   const employee={role,name,model:rawModel(nativeModel,harness)||'尚未设置',harness:HARNESSES[harness]??provider,state:live?'current':'not_started',configuredModel:launch?.model?rawModel(launch.model,configuredHarness):null,pendingChange:!!live&&!!launch&&(live.provider!==launch.provider||live.model!==launch.model)};
   if(e.connection.mode==='account'){account??={id:'codex-account',label:'OpenAI · GPT 账号',kind:'account',employees:[]};account.employees.push(employee);continue;}
   const selected=activeConnection(root,connectionFor(config,secrets,shared,role)),key=selected.apiKey,url=selected.baseUrl,origin=new URL(url).origin,id=hash(origin+'\n'+key).slice(0,18);
   if(!groups.has(id))groups.set(id,{id,origin,key,quotaSource:config.quotaSources?.[origin],isShared:origin===new URL(shared.apiBaseUrl).origin&&key===activeConnection(root,sharedConnection(shared)).apiKey,keySlot:selected.activeKey,backupEnabled:selected.backupEnabled,alert:channelPolicy(settings(),origin),employees:[]});groups.get(id).employees.push(employee);
  }
  return {groups:[...groups.values()],account,revision:hash(JSON.stringify([...groups.values(),account]))};
 }
 async function remote(g,force){const meta={id:g.id,label:new URL(g.origin).hostname,kind:'gateway',origin:g.origin,sourceUrl:g.origin,alert:g.alert,host:new URL(g.origin).hostname,employees:g.employees,keySlot:g.keySlot,backupEnabled:g.backupEnabled};let q;
  if(g.quotaSource?.type==='placeholder')return {...meta,status:'unavailable',stale:false,remaining:null,remainingPercent:null,currency:null,placeholder:true,error:{message:g.quotaSource.message??'暂不可查询'}};
  try{if(g.isShared)q=await sharedReader.read({force});else{const response=await fetchImpl(g.origin+(g.origin==='https://api.deepseek.com'?'/user/balance':'/api/usage/token'),{headers:{Accept:'application/json',Authorization:'Bearer '+g.key},redirect:'error',signal:AbortSignal.timeout(10000)});if(!response.ok)throw Object.assign(Error('quota unavailable'),{httpStatus:response.status});q={...(g.origin==='https://api.deepseek.com'?deepseekQuota:tokenQuota)(await response.json()),status:'ok',stale:false,checkedAt:new Date(now()).toISOString(),error:null};}}
  catch(e){q={...(successes.get(g.id)??{}),status:successes.has(g.id)?'stale':'unavailable',stale:true,error:{message:e.httpStatus?'渠道额度接口返回 '+e.httpStatus:'渠道未提供可用的 Key 额度信息'},attemptedAt:new Date(now()).toISOString()};}
  if(q.status==='ok')successes.set(g.id,q);return {...meta,...q};
 }
 async function readAll({force=false}={}){let s;try{s=sources();}catch{return {channels:[],status:'error',refreshMs:REFRESH_MS,error:{message:'渠道配置暂不可读'}};}
  if(s.revision!==revision){revision=s.revision;cache=null;last=-Infinity;for(const id of successes.keys())if(!s.groups.some(g=>g.id===id))successes.delete(id);}
  if(pending)return pending;if(cache&&now()-last<(force?5000:REFRESH_MS))return cache;
  last=now();const generation=revision;
  pending=(async()=>{const channels=await Promise.all(s.groups.map(g=>remote(g,force)));if(s.account){let q;try{const result=await client().listProviderUsage();q={...accountQuota(result.providers?.find(p=>p.providerId==='codex')),checkedAt:result.fetchedAt};}catch{q={status:'unavailable',stale:true,error:{message:'Paseo 账号额度暂不可查询'}};}channels.push({...s.account,...q});}const result={status:'ok',attemptedAt:new Date(last).toISOString(),refreshMs:REFRESH_MS,channels};if(sources().revision!==generation)return {status:'configuration_changed',channels:[],refreshMs:REFRESH_MS};cache=result;return result;})().finally(()=>{pending=null;});return pending;
 }
 return {read:readAll};
}
