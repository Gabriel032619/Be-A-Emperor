import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import {sharedConnection,activeConnection} from '../configuration/failover.mjs';

export const REFRESH_MS = 120000;
export const MANAGER_URL = 'https://gateway.example.invalid/quota_manager/';
const number = value => typeof value === 'number' && Number.isFinite(value);

// Only display fields cross the local HTTP boundary, never the member record,
// token identity, raw response errors, request headers or local config.
export function normalizeQuota(body) {
  const member = body?.member, day = body?.day, currency = body?.currency, unit = body?.quota_per_unit;
  if (!number(unit) || unit <= 0 || !number(member?.remain_quota) || typeof member?.unlimited_quota !== 'boolean' ||
      !['CNY','USD','CUSTOM','TOKENS'].includes(currency?.type) || !number(currency?.usd_rate) || currency.usd_rate <= 0) throw Error('invalid_response');
  if (day && (!number(day.base_quota) || !number(day.added_quota) || day.base_quota < 0 || day.added_quota < 0 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(day.date))) throw Error('invalid_response');
  const rate = currency.type === 'TOKENS' ? 1 : currency.usd_rate;
  const amount = raw => {
    if (!number(raw)) return null;
    const result = raw / unit * rate;
    if (!Number.isFinite(result)) throw Error('invalid_response');
    return result;
  };
  const total = day ? day.base_quota + day.added_quota : null;
  return {
    currency:{type:currency.type,symbol:({CNY:'¥',USD:'$',TOKENS:''})[currency.type]??String(currency.symbol??'').slice(0,8)},
    remaining:amount(member.remain_quota),unlimited:member.unlimited_quota,
    todayTotal:amount(total),settledUsage:amount(body.settled_usage_quota),date:day?.date??null,
    remainingPercent:total>0&&!member.unlimited_quota?Math.min(100,Math.max(0,member.remain_quota/total*100)):null,
    sourceSyncedAt:number(member.synced_at)&&member.synced_at>0&&member.synced_at<1e11?new Date(member.synced_at*1000).toISOString():null,
  };
}

export function createQuotaReader({configPath,managerUrl=MANAGER_URL,fetchImpl=fetch,
  root=configPath?path.join(path.dirname(configPath),'teams','team'):null,now=Date.now,refreshMs=REFRESH_MS,minRefreshMs=5000,timeoutMs=10000}={}) {
  let fingerprint=null,generation=0,cache=null,lastSuccess=null,lastAttempt=-Infinity,pending=null;
  const base={sourceUrl:managerUrl,refreshMs};
  function config() {
    const data=JSON.parse(fs.readFileSync(configPath,'utf8'));
    const selected=activeConnection(root,sharedConnection(data));data.apiKey=selected.apiKey;
    const source=new URL(data.quotaManagerUrl||managerUrl),api=new URL(data.apiBaseUrl);base.sourceUrl=source.href;
    if(source.protocol!=='https:'||source.origin!==api.origin||source.username||source.password||source.search||source.hash||
       typeof data.apiKey!=='string'||!data.apiKey.trim())throw Error('invalid_config');
    return {key:data.apiKey.trim(),endpoint:new URL('api/v1/quota',source).href,
      fingerprint:crypto.createHash('sha256').update(source.href+'\n'+api.origin+'\n'+data.apiKey.trim()).digest('hex')};
  }
  function reset(next){fingerprint=next;generation++;cache=null;lastSuccess=null;lastAttempt=-Infinity;pending=null;}
  function unavailable(code,message,httpStatus){return {...base,...lastSuccess,status:lastSuccess?'stale':'error',stale:true,
    checkedAt:lastSuccess?.checkedAt??null,attemptedAt:new Date(now()).toISOString(),error:{code,message,...(httpStatus?{httpStatus}:{})}};}
  async function read({force=false}={}) {
    let c;try{c=config();}catch{reset(null);return unavailable('configuration','共享网关配置暂不可读');}
    if(c.fingerprint!==fingerprint)reset(c.fingerprint);
    if(pending)return pending;
    if(cache&&now()-lastAttempt<(force?minRefreshMs:refreshMs))return cache;
    const current=generation;lastAttempt=now();
    pending=(async()=>{
      let result;
      try{
        const response=await fetchImpl(c.endpoint,{method:'GET',headers:{Accept:'application/json',Authorization:'Bearer '+c.key},
          redirect:'error',signal:AbortSignal.timeout(timeoutMs)});
        if(!response.ok){const denied=response.status===401||response.status===403;
          result=unavailable(denied?'authentication':'upstream',denied?'额度查询认证失败，请检查共享网关配置':'额度服务暂时不可用',response.status);
        }else{const values=normalizeQuota(await response.json());
          result={...base,...values,status:'ok',stale:false,attemptedAt:new Date(lastAttempt).toISOString(),checkedAt:new Date(now()).toISOString(),error:null};}
      }catch{result=unavailable('unavailable','暂时无法查询额度，保留上次成功数据');}
      // Rotating a key must invalidate both its cached and in-flight results.
      let unchanged=false;try{unchanged=config().fingerprint===c.fingerprint;}catch{}
      if(!unchanged||generation!==current){if(generation===current)reset(null);
        return {...base,status:'error',stale:true,checkedAt:null,error:{code:'configuration_changed',message:'共享配置已更新，请重新刷新'}};}
      if(result.status==='ok')lastSuccess=result;
      cache=result;return result;
    })().finally(()=>{if(generation===current)pending=null;});
    return pending;
  }
  return {read};
}
