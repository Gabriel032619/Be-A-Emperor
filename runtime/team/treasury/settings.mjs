import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function validThreshold(value) {
 return typeof value==='number'&&Number.isFinite(value)&&value>=0.01&&value<=1000000&&Math.abs(value*100-Math.round(value*100))<0.000001;
}
export function channelOrigin(value){let u;try{u=new URL(value);}catch{throw Error('渠道须使用完整 API origin');}if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.search||u.hash||u.pathname!=='/')throw Error('渠道须仅包含协议和域名');return u.origin;}
export function channelPolicy(settings,origin){const custom=settings.channels?.[origin];return {thresholdCny:custom?.thresholdCny??settings.thresholdCny,enabled:settings.enabled&&(custom?.enabled??true),custom:!!custom};}
export function readSettings(home) {
 const file=path.join(home,'settings.json');
 if(!fs.existsSync(file)){
  const config=JSON.parse(fs.readFileSync(path.join(home,'config.json'),'utf8'));
  const thresholdCny=config.thresholdCny??50;
  if(!validThreshold(thresholdCny))throw Error('提醒阈值配置无效');
  return {thresholdCny,enabled:true,channels:{},revision:0,updatedAt:null,intervalMs:120000};
 }
 const s=JSON.parse(fs.readFileSync(file,'utf8'));
 if(!validThreshold(s.thresholdCny)||typeof s.enabled!=='boolean'||!Number.isSafeInteger(s.revision)||s.revision<0)throw Error('提醒设置损坏，请检查配置');
 const channels=s.channels??{};if(!channels||typeof channels!=='object'||Array.isArray(channels))throw Error('渠道提醒设置损坏');
 for(const [origin,p]of Object.entries(channels)){if(channelOrigin(origin)!==origin||!validThreshold(p?.thresholdCny)||typeof p.enabled!=='boolean')throw Error('渠道提醒设置损坏');}
 return {channels,thresholdCny:s.thresholdCny,enabled:s.enabled,revision:s.revision,updatedAt:s.updatedAt??null,intervalMs:120000};
}
export function updateSettings(home,args,{actor='treasury'}={}) {
 if(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(k=>!['thresholdCny','enabled','expectedRevision','channelOrigin'].includes(k)))throw Error('只能修改人民币提醒阈值或提醒开关');
 if(!Number.isSafeInteger(args.expectedRevision)||args.expectedRevision<0)throw Error('请先读取设置并提交其 revision');
 if(args.thresholdCny===undefined&&args.enabled===undefined)throw Error('请提供提醒阈值或开关');
 if(args.thresholdCny!==undefined&&!validThreshold(args.thresholdCny))throw Error('阈值须为0.01至1000000元，最多两位小数');
 if(args.enabled!==undefined&&typeof args.enabled!=='boolean')throw Error('enabled须为布尔值');
 const origin=args.channelOrigin===undefined?null:channelOrigin(args.channelOrigin);
 const lock=path.join(home,'settings.lock');let fd;
 try{fd=fs.openSync(lock,'wx',0o600);}catch{throw Error('设置正在更新，请稍后重新读取再修改');}
 try{
  const before=readSettings(home);
  if(before.revision!==args.expectedRevision)throw Error('设置已被更新，请重新读取后再修改');
  const channels=structuredClone(before.channels),prior=origin?(channels[origin]??{thresholdCny:before.thresholdCny,enabled:true}):before;
  const thresholdCny=args.thresholdCny??prior.thresholdCny,enabled=args.enabled??prior.enabled;
  if(thresholdCny===prior.thresholdCny&&enabled===prior.enabled&&(!origin||channels[origin]))return {...before,changed:false};
  if(origin)channels[origin]={thresholdCny,enabled};
  const after={thresholdCny:origin?before.thresholdCny:thresholdCny,enabled:origin?before.enabled:enabled,channels,revision:before.revision+1,updatedAt:new Date().toISOString(),intervalMs:120000};
  const temp=path.join(home,'settings.'+crypto.randomUUID()+'.tmp');
  fs.writeFileSync(temp,JSON.stringify(after,null,2)+'\n',{mode:0o600});fs.renameSync(temp,path.join(home,'settings.json'));
  fs.appendFileSync(path.join(home,'settings-audit.jsonl'),JSON.stringify({at:after.updatedAt,actor,before,after})+'\n',{mode:0o600});
  return {...after,changed:true};
 }finally{fs.closeSync(fd);fs.unlinkSync(lock);}
}
