import fs from 'node:fs';
import path from 'node:path';
import {atomic,hash,read,connectionFor} from './core.mjs';

export function sharedConnection(shared){return {baseUrl:shared.apiBaseUrl,apiKey:shared.apiKey,backupApiKey:shared.backupApiKey,backupEnabled:shared.backupEnabled!==false};}
export function fingerprint(c){return hash([c.baseUrl,c.apiKey,c.backupApiKey]);}
function statePath(root,c){return path.join(root,'configuration','key-router','states',fingerprint(c)+'.json');}
export function keyStatus(root,c){
 const configured=!!c?.backupApiKey,enabled=configured&&c.backupEnabled!==false;
 let state={};try{state=read(statePath(root,c));}catch{}
 return {backupKeyConfigured:configured,backupEnabled:enabled,activeKey:enabled&&state.activeKey==='backup'?'backup':'primary',
  switchedAt:enabled?state.switchedAt??null:null,reason:enabled?state.reason??null:null,backupExhausted:enabled&&state.backupExhausted===true};
}
export function activeConnection(root,c){const status=keyStatus(root,c);return {...c,apiKey:status.activeKey==='backup'?c.backupApiKey:c.apiKey,...status};}
export function markExhausted(root,c,slot){
 const old=keyStatus(root,c);if(!old.backupEnabled)return false;
 if(slot==='primary'&&old.activeKey==='backup')return true;
 atomic(statePath(root,c),{activeKey:'backup',switchedAt:old.switchedAt??new Date().toISOString(),reason:'primary_quota_exhausted',backupExhausted:slot==='backup'});
 return true;
}
export function resetPrimary(root,c){atomic(statePath(root,c),{activeKey:'primary'});}
export function resolveRoute(root,route){
 const config=read(path.join(root,'config.json')),shared=read(config.sharedConfigFile);
 if(route==='shared')return sharedConnection(shared);
 if(!route.startsWith('employee-'))throw Error('Unknown connection');
 const role=route.slice(9);if(!Object.hasOwn(config.employees,role)||config.employees[role].connection.mode==='account')throw Error('Unknown connection');
 return connectionFor(config,read(path.join(root,'config.secrets.json')),shared,role);
}
export function quotaExhausted(status,body){
 if(![400,401,402,403,429].includes(status)||!body||typeof body!=='object')return false;
 const error=body.error??body;const code=String(error.code??error.type??'').toLowerCase();
 if(['insufficient_quota','insufficient_balance','balance_not_enough','quota_exhausted','billing_hard_limit_reached','credit_balance_too_low'].includes(code))return true;
 const message=String(error.message??body.message??'');
 // Do not confuse per-minute limits, context limits or a missing model channel with exhausted credit.
 if(/rate.?limit|per.?minute|per.?second|context|tokens per|requests per|too many requests/i.test(message))return false;
 return /(?:insufficient|exhausted|depleted) (?:account |credit |token )?(?:balance|credits?|quota)|(?:credit |account )?balance (?:is )?(?:too low|insufficient|exhausted)|余额不足|额度不足|额度已(?:用尽|耗尽)|配额已(?:用尽|耗尽)|令牌额度已用尽/i.test(message);
}
