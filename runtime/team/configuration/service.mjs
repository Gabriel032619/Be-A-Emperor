import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {readSettings,updateSettings} from '../treasury/settings.mjs';
import {keyStatus,sharedConnection,resetPrimary} from './failover.mjs';
import {launchConnection} from './key-router.mjs';
import {CONTEXT_DEFAULTS,validateContext,contextFor} from './context.mjs';
import {ROOT,read,hash,atomic,family,rawModel,modelId,allowed,validateUrl,validateKey,connectionFor,initialize,HARNESSES,kimiConfiguration} from './core.mjs';
function alertSettings(root){const home=path.join(root,'treasury');return fs.existsSync(path.join(home,'settings.json'))||fs.existsSync(path.join(home,'config.json'))?readSettings(home):{thresholdCny:50,enabled:true,channels:{},revision:0,intervalMs:120000};}
export class TeamConfigService {
 constructor({root=ROOT,getApi,kimiFile='__KIMI_CONFIG__'}={}){this.root=root;this.getApi=getApi;this.kimiFile=kimiFile;this.busy=false;}
 async state(){const lock=path.join(this.root,'configuration','saving.lock');if(fs.existsSync(lock)){try{process.kill(read(lock).pid,0);}catch(e){if(e.code==='ESRCH')fs.unlinkSync(lock);}}const api=this.getApi();if(!api)throw Error('Paseo 尚未连接，请稍后重试');const {config:paseo}=await api.config.get();const config=initialize(this.root,paseo),secrets=read(path.join(this.root,'config.secrets.json')),shared=read(config.sharedConfigFile);return {api,paseo,config,secrets,shared};}
 async read(){const {paseo,config,secrets,shared}=await this.state();const alerts=alertSettings(this.root);return {revision:hash({config,profiles:paseo.agentProfiles,shared:hash(shared),alerts}),alertSettings:alerts,configPath:path.join(this.root,'config.json'),updatedAt:config.updatedAt,contextDefaults:validateContext(config.contextDefaults??CONTEXT_DEFAULTS),shared:{baseUrl:shared.apiBaseUrl,keyConfigured:!!shared.apiKey,...keyStatus(this.root,sharedConnection(shared))},employees:Object.entries(config.employees).map(([role,e])=>{const p=paseo.agentProfiles.find(p=>p.id===e.profileId);if(!p)return {role,name:role,unavailable:true,contextPolicy:contextFor(config,role)};const harness=family(p.provider);return {role,contextPolicy:contextFor(config,role),profileId:p.id,name:role==='brick'?'砖':p.name.replace(/^团队 · /,''),provider:p.provider,harness,harnessLabel:HARNESSES[harness],model:rawModel(p.model??'',harness),nativeModel:p.model,connectionNotice:harness==='kimi'&&e.connection.mode==='custom'&&!p.model?.startsWith('paseo-team-'+role+'-')?'当前 Paseo 模型选择了其他 Kimi 连接。保存此员工可重新应用专用 URL/Key。':null,modeId:p.modeId??'',thinkingOptionId:p.thinkingOptionId??'',providers:allowed(role,p.provider).map(id=>({id,label:HARNESSES[family(id)]})),connection:{...(e.connection.mode==='account'?{}:keyStatus(this.root,connectionFor(config,secrets,shared,role))),mode:e.connection.mode,baseUrl:e.connection.baseUrl??shared.apiBaseUrl,keyConfigured:e.connection.mode==='custom'&&e.connection.secretRef?!!secrets.keys[e.connection.secretRef]:!!shared.apiKey,keySource:e.connection.secretRef?'custom':e.connection.mode==='account'?'account':'shared'},effect:harness==='kimi'?'新会话使用新连接；旧会话需选择新连接模型条目。':'新会话使用新配置；现有会话模型不自动改变，URL/Key 需重新加载员工。'};})};}
 async save(input){
  if(this.busy)throw Error('正在保存配置，请稍后再试');this.busy=true;
  const lock=path.join(this.root,'configuration','saving.lock');
  let locked=false;
  try{
   const before=await this.read();if(input.revision!==before.revision)throw Error('配置已被其他窗口或 Paseo 修改，请重新读取后保存');
   if(!input||!['employee','shared','context','contextDefaults','resetPrimary','channelAlert'].includes(input.kind))throw Error('无效配置请求');
   const state=await this.state(),{api,paseo}=state;let {config,secrets,shared}=state;
   config=structuredClone(config);secrets=structuredClone(secrets);shared=structuredClone(shared);const profiles=structuredClone(paseo.agentProfiles),providers={};
   const changedRoles=[];
   if(input.kind==='channelAlert'){
    const origins=new Set([new URL(shared.apiBaseUrl).origin,...Object.values(config.employees).filter(e=>e.connection.mode==='custom').map(e=>new URL(e.connection.baseUrl||shared.apiBaseUrl).origin)]);
    if(!origins.has(input.channelOrigin))throw Error('渠道必须来自当前团队连接');
    updateSettings(path.join(this.root,'treasury'),{channelOrigin:input.channelOrigin,thresholdCny:input.thresholdCny,enabled:input.enabled,expectedRevision:before.alertSettings.revision},{actor:'local-dashboard'});
    return {ok:true,message:'该渠道提醒线已保存，其余渠道保持原值；两分钟内按新设置监测。',config:await this.read()};
   }
   if(input.kind==='resetPrimary'){
    if(input.role!=='shared'&&(!Object.hasOwn(config.employees,input.role)||config.employees[input.role].connection.mode!=='custom'))throw Error('请选择共享网关或员工专用连接');
    const connection=input.role==='shared'?sharedConnection(shared):connectionFor(config,secrets,shared,input.role);
    resetPrimary(this.root,connection);
    return {ok:true,message:'已切回主 Key，已接入转发服务的会话从下一次请求生效；不会重启员工。',config:await this.read()};
   }
   function updateBackup(target,request,custom=false){
    if(!request)return;
    if(!['keep','replace','remove'].includes(request.action)||typeof request.enabled!=='boolean')throw Error('无效备用 Key 设置');
    if(request.action==='remove'){delete target.backupApiKey;delete target.backupSecretRef;target.backupEnabled=false;return;}
    if(request.action==='replace'){
     const key=validateKey(request.apiKey);
     if(custom){const ref='backup-'+crypto.randomUUID();secrets.keys[ref]=key;target.backupSecretRef=ref;}else target.backupApiKey=key;
    }
    const key=custom?secrets.keys[target.backupSecretRef]:target.backupApiKey;
    if(request.enabled&&!key)throw Error('请先填写备用 Key，再启用自动切换');
    const primary=custom?(target.secretRef?secrets.keys[target.secretRef]:shared.apiKey):target.apiKey;
    if(key&&key===primary)throw Error('备用 Key 必须与主 Key 不同');
    target.backupEnabled=request.enabled;
   }
   if(input.kind==='context'||input.kind==='contextDefaults'){
    if(input.kind==='contextDefaults'){config.contextDefaults=validateContext(input.values);changedRoles.push(...Object.keys(config.employees).filter(r=>contextFor(config,r).mode==='inherit'));}
    else {
     if(!Object.hasOwn(config.employees,input.role))throw Error('未知员工');
     if(!['inherit','custom'].includes(input.mode))throw Error('请选择继承团队默认值或单独配置');
     config.employees[input.role].contextPolicy=input.mode==='inherit'?{mode:'inherit'}:{mode:'custom',values:validateContext(input.values)};changedRoles.push(input.role);
    }
    // Context-only saves never patch profiles, launchers, connections or credentials.
    fs.mkdirSync(path.dirname(lock),{recursive:true,mode:0o700});try{fs.writeFileSync(lock,JSON.stringify({pid:process.pid,at:new Date().toISOString()}),{mode:0o600,flag:'wx'});locked=true;}catch{throw Error('另一个配置操作尚未结束，请稍后重试');}
    if((await this.read()).revision!==input.revision)throw Error('配置已被其他窗口或 Paseo 修改，请重新读取后保存');
    const backup=path.join(this.root,'backups','context-'+crypto.randomUUID());fs.mkdirSync(backup,{recursive:true,mode:0o700});fs.copyFileSync(path.join(this.root,'config.json'),path.join(backup,'config.json'));fs.chmodSync(path.join(backup,'config.json'),0o600);
    config.revision++;config.updatedAt=new Date().toISOString();atomic(path.join(this.root,'config.json'),config);
    fs.appendFileSync(path.join(this.root,'configuration','changes.jsonl'),JSON.stringify({at:config.updatedAt,kind:input.kind,roles:changedRoles,revision:config.revision,backup})+'\n',{mode:0o600});
    return {ok:true,message:'上下文策略已保存。户部下次采样（两分钟内）采用新额度；员工在下一工单边界按常驻规则处理，当前工作不会中断。',config:await this.read()};
   }
   if(input.kind==='employee'){
    if(!Object.hasOwn(config.employees,input.role))throw Error('未知员工');const e=config.employees[input.role],p=profiles.find(x=>x.id===e.profileId);
    if(!p||!allowed(input.role,p.provider).includes(input.provider))throw Error('该职能需保留专用 harness；可修改模型和连接');
    const harness=family(input.provider);if(typeof input.model!=='string'||!input.model.trim()||input.model.length>240||/[\r\n\x00]/.test(input.model))throw Error('请填写准确模型 ID');
    const changedHarness=harness!==family(p.provider);p.provider=input.provider;p.model=modelId(input.model.trim(),harness);
    if(changedHarness){delete p.modeId;delete p.thinkingOptionId;delete p.featureValues;}
    if(harness==='codex'){if(input.connection?.mode!=='account')throw Error('Codex 保持 GPT 账号认证');e.connection={mode:'account'};}
    else if(input.connection?.mode==='shared')e.connection={mode:'shared'};
    else if(input.connection?.mode==='custom'){
     const c={mode:'custom',baseUrl:validateUrl(input.connection.baseUrl||shared.apiBaseUrl),...(e.connection.mode==='custom'?{backupSecretRef:e.connection.backupSecretRef,backupEnabled:e.connection.backupEnabled}:{})};
     if(input.connection.apiKey){const ref=input.role+'-'+crypto.randomUUID();secrets.keys[ref]=validateKey(input.connection.apiKey);c.secretRef=ref;}
     else if(input.connection.keySource!=='shared'&&e.connection.secretRef)c.secretRef=e.connection.secretRef;
     updateBackup(c,input.connection.backup,true);e.connection=c;
    }else throw Error('请选择共享网关或员工专用连接');
    changedRoles.push(input.role);
   }else{
    shared.apiBaseUrl=validateUrl(input.baseUrl);if(input.apiKey)shared.apiKey=validateKey(input.apiKey);
    updateBackup(shared,input.backup);
    if(!shared.apiKey)throw Error('共享 Key 尚未配置');
    // This is the existing shared gateway; update root URL for consumers using Anthropic.
    if('baseUrl' in shared)shared.baseUrl=shared.apiBaseUrl.replace(/\/v1\/?$/,'');
    changedRoles.push(...Object.keys(config.employees).filter(r=>config.employees[r].connection.mode==='shared'||!config.employees[r].connection.secretRef&&config.employees[r].connection.mode==='custom'));
   }
   let kimiText=null,kimiChanged=false;
   for(const role of changedRoles){const e=config.employees[role],p=profiles.find(p=>p.id===e.profileId),h=family(p.provider);
    if(h==='kimi'){kimiText??=fs.readFileSync(this.kimiFile,'utf8');const connection=await launchConnection(this.root,e.connection.mode==='shared'?'shared':'employee-'+role,connectionFor(config,secrets,shared,role));const k=kimiConfiguration({configText:kimiText,role,model:p.model,...connection});kimiText=k.text;kimiChanged=true;p.model=k.alias;}
    const original=paseo.providers?.[p.provider]??(p.provider==='team-worker-claude'?{extends:'claude',label:'Claude Code · 团队 worker',paseoTools:{enabled:false}}:{});
    if(h!=='codex'){
     const additions=[...(providers[p.provider]?.additionalModels??original.additionalModels??[])];if(!additions.some(m=>m.id===p.model))additions.push({id:p.model,label:h==='kimi'?p.name+' · '+rawModel(p.model,h)+' · 连接 '+p.model.split('/')[0].slice(-6):rawModel(p.model,h)});
     providers[p.provider]={...original,additionalModels:additions};
    }
    e.launch={provider:p.provider,model:p.model,harness:h};
   }
   config.revision++;config.updatedAt=new Date().toISOString();
   fs.mkdirSync(path.dirname(lock),{recursive:true,mode:0o700});try{fs.writeFileSync(lock,JSON.stringify({pid:process.pid,at:config.updatedAt}),{mode:0o600,flag:'wx'});locked=true;}catch{throw Error('另一个配置操作尚未结束，请稍后重试');}
   const backup=path.join(this.root,'backups','config-'+Date.now());fs.mkdirSync(backup,{recursive:true,mode:0o700});
   for(const file of ['config.json','config.secrets.json']){const p=path.join(this.root,file);fs.copyFileSync(p,path.join(backup,file));fs.chmodSync(path.join(backup,file),0o600);}
   atomic(path.join(backup,'profiles.json'),paseo.agentProfiles);if(input.kind==='shared')atomic(path.join(backup,'shared-api.json'),state.shared);
   if(kimiChanged){fs.copyFileSync(this.kimiFile,path.join(backup,'kimi-config.toml'));fs.chmodSync(path.join(backup,'kimi-config.toml'),0o600);const tmp=this.kimiFile+'.team-'+process.pid+'.tmp';fs.writeFileSync(tmp,kimiText,{mode:0o600});fs.renameSync(tmp,this.kimiFile);}
   // Keep all prior secret references so a failure cannot invalidate the old configuration.
   atomic(path.join(this.root,'config.secrets.json'),secrets);
   const patch={agentProfiles:profiles,...(Object.keys(providers).length?{providers}:{})};
   await api.config.patch(patch);
   if(input.kind==='shared')atomic(config.sharedConfigFile,shared);
   atomic(path.join(this.root,'config.json'),config);
   fs.appendFileSync(path.join(this.root,'configuration','changes.jsonl'),JSON.stringify({at:config.updatedAt,kind:input.kind,roles:changedRoles,revision:config.revision,backup})+'\n',{mode:0o600});
   return {ok:true,message:'已保存。新会话使用新配置；当前员工不会被重启或中断。',config:await this.read()};
  }finally{if(locked)try{fs.unlinkSync(lock);}catch{}this.busy=false;}
 }
}
