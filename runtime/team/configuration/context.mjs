import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';

export const CONTEXT_DEFAULTS=Object.freeze({targetTokens:30000,warnTokens:40000,compactTokens:60000,maxTokens:100000});
export const canonicalRole=role=>({reviewerCodex:'review_codex',reviewerClaude:'review_claude'}[role]??role);
export function validateContext(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!Object.hasOwn(CONTEXT_DEFAULTS,k)))throw Error('无效的上下文策略');
 for(const k of Object.keys(CONTEXT_DEFAULTS))if(!Number.isSafeInteger(value[k])||value[k]<1000||value[k]>2000000)throw Error('上下文额度须为 1,000–2,000,000 之间的整数 token');
 if(!(value.targetTokens<=value.warnTokens&&value.warnTokens<value.compactTokens&&value.compactTokens<=value.maxTokens))throw Error('须满足：日常目标 ≤ 预警线 < 压缩线 ≤ 接单上限');
 return Object.fromEntries(Object.keys(CONTEXT_DEFAULTS).map(k=>[k,value[k]]));
}
export function contextFor(config={},role){
 const defaults=validateContext(config.contextDefaults??CONTEXT_DEFAULTS);
 const custom=config.employees?.[canonicalRole(role)]?.contextPolicy;
 return {mode:custom?.mode==='custom'?'custom':'inherit',effective:custom?.mode==='custom'?validateContext(custom.values):defaults};
}
export function contextSnapshot(config={}){
 return {defaults:validateContext(config.contextDefaults??CONTEXT_DEFAULTS),employees:Object.fromEntries(Object.keys(config.employees??{}).map(role=>[role,contextFor(config,role)]))};
}
export function loadContext(root,role){
 let config={};try{config=JSON.parse(fs.readFileSync(path.join(root,'config.json'),'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
 return role?contextFor(config,role):contextSnapshot(config);
}
export function formatContext(role,policy){
 const p=policy.effective,version=crypto.createHash('sha256').update(JSON.stringify(p)).digest('hex').slice(0,10);
 return `[员工上下文策略 ${version}; role=${canonicalRole(role)}] 日常目标 ${p.targetTokens} token；预警 ${p.warnTokens}；安全工单边界压缩 ${p.compactTokens}；接单上限 ${p.maxTokens}。达到上限先维护再接普通新任务，当前在途操作正常完成，不截断或重启。史官校验短续接卡后由原生父级执行压缩，必要时安全换 session；仅写摘要不算压缩。下一次实际输入应回到日常目标附近。闲置无任务不为维护唤醒。`;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),args=process.argv.slice(2);
 if(args.length===2&&args[0]==='--role'&&/^[A-Za-z_]+$/.test(args[1]))console.log(formatContext(args[1],loadContext(root,args[1])));
 else if(args.length===1&&args[0]==='--all')console.log(JSON.stringify(loadContext(root),null,2));
 else {console.error('用法：node configuration/context.mjs --role 岗位 或 --all');process.exitCode=1;}
}
