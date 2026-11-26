import {selectBinding,assertPromptScope} from '../services/scope.mjs';
import {serveCatalogIfUnbound} from '../services/catalog.mjs';
import {withTeamConnection} from '__PASEO_HOME__/teams/team/configuration/runtime.mjs';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {spawn} from 'node:child_process';
import {Observer} from './collector.mjs';
import {injectedPrompt} from './core.mjs';
const root=path.dirname(new URL(import.meta.url).pathname);
if(await serveCatalogIfUnbound(path.dirname(root),'treasury'))process.exit(0);
const shared=withTeamConnection(JSON.parse(fs.readFileSync('__PASEO_HOME__/shared-api.json','utf8')),'deepseek');
if(!shared.models?.deepseek?.length||!shared.apiKey)throw Error('DeepSeek 共享凭据未配置');
const dshHome=path.join(root,'deepseek-home');fs.mkdirSync(dshHome,{recursive:true,mode:0o700});
const selection={provider:'paseo-deepseek',model:shared.models.deepseek[0]};
const patch=[
 {id:'llm-pi-ai',config:{providers:{'paseo-deepseek':{displayName:'Paseo 统一网关 · DeepSeek',apiKeyEnv:'PASEO_SHARED_API_KEY',api:'openai-completions',baseURL:shared.apiBaseUrl.replace(/\/$/,''),compat:{supportsDeveloperRole:false,maxTokensField:'max_tokens',thinkingFormat:'deepseek'},defaultContextWindow:128000,defaultMaxTokens:8192,models:shared.models.deepseek.map(id=>({id,name:id,reasoningEfforts:{off:null,high:'high',max:'max'}}))}}}},
 {id:'agent-default-model',config:selection},{id:'acp',config:selection},
 {id:'agent-instructions',disabled:true},{id:'skill-filesystem',disabled:true},
 {insert:[{id:'treasury-settings',name:path.join(root,'guard.mjs')}]}
];
const patchFile=path.join(dshHome,'treasury.patch.'+process.pid+'.json');fs.writeFileSync(patchFile,JSON.stringify(patch),{mode:0o600});
const child=spawn('__NODE_BIN__',['__PASEO_HOME__/integrations/deepseek-harness/node_modules/@deepseek-ai/dsh/lib/bin.js','acp','--patch',patchFile],{stdio:['pipe','pipe','inherit'],env:{...process.env,DSH_HOME:dshHome,PASEO_SHARED_API_KEY:shared.apiKey,DSH_TELEMETRY_MODE:'DISABLED'}});
const sessions=new Map();const pending=new Map();const observers=new Map();const initRequests=new Set();
function guarded(nativeId){try{const rows=fs.readFileSync(path.join(root,'guard-audit.jsonl'),'utf8').trim().split('\n').map(JSON.parse).filter(x=>x.pid===child.pid);return nativeId?rows.some(x=>x.event==='agent_guarded'&&x.agentId===nativeId&&x.visibleTools.length===3&&['get_treasury_settings','set_treasury_alert','get_treasury_usage'].every(n=>x.visibleTools.includes(n))):rows.some(x=>x.event==='guard_installed');}catch{return false;}}
function getBinding(cwd){return selectBinding(path.dirname(root),'treasury',{agentId:process.env.PASEO_AGENT_ID,cwd});}
function getObserver(binding){if(!observers.has(binding.runId))observers.set(binding.runId,new Observer(binding));return observers.get(binding.runId);}
const sendChild=m=>child.stdin.write(JSON.stringify(m)+'\n');const sendParent=m=>process.stdout.write(JSON.stringify(m)+'\n');
async function fromParent(m){
 try {
  if(m.method==='initialize')initRequests.add(m.id);
  if(['session/new','session/resume','session/load'].includes(m.method)){
   const b=getBinding(m.params.cwd);pending.set(m.id,{binding:b,nativeId:m.params.sessionId});m.params={...m.params,mcpServers:[]};
  }
  if(m.method==='session/prompt'){
   const b=sessions.get(m.params.sessionId);assertPromptScope(b,m.params.prompt);if(!b)throw Error('户部会话尚未绑定团队');
   const accessDir=path.join(root,'turn-access');fs.mkdirSync(accessDir,{recursive:true,mode:0o700});
   const text=(m.params.prompt??[]).filter(p=>p.type==='text').map(p=>p.text).join('\n').trimStart();
   fs.writeFileSync(path.join(accessDir,m.params.sessionId+'.json'),JSON.stringify({pid:child.pid,allowSettings:!text.startsWith('[团队'),at:new Date().toISOString()}),{mode:0o600});
   let snapshot;try{snapshot=await getObserver(b).refresh();}catch{snapshot={observedAt:new Date().toISOString(),connected:false,runId:b.runId,error:'最新状态不可用；不得把历史记录视为实时数据。'};}
   m.params={...m.params,prompt:[{type:'text',text:injectedPrompt(snapshot)},...(m.params.prompt??[])]};
  }
  sendChild(m);
 }catch{if(m.id!==undefined)sendParent({jsonrpc:'2.0',id:m.id,error:{code:-32602,message:'户部只允许操作已绑定团队的余额提醒，当前请求无法处理。'}});}
}
readline.createInterface({input:process.stdin}).on('line',line=>{try{void fromParent(JSON.parse(line));}catch{}}).on('close',()=>child.kill('SIGTERM'));
readline.createInterface({input:child.stdout}).on('line',line=>{
 try{const m=JSON.parse(line);
  if(initRequests.has(m.id)){initRequests.delete(m.id);if(m.result&&!guarded()){sendParent({jsonrpc:'2.0',id:m.id,error:{code:-32603,message:'户部受限工具保护未加载，已拒绝启动'}});child.kill('SIGTERM');return;}}
  if(pending.has(m.id)){const entry=pending.get(m.id);pending.delete(m.id);const sid=m.result?.sessionId??entry.nativeId;if(m.result){if(!sid||!guarded(sid)){sendParent({jsonrpc:'2.0',id:m.id,error:{code:-32603,message:'户部会话受限工具保护未生效，已拒绝启动'}});child.kill('SIGTERM');return;}sessions.set(sid,entry.binding);}}
  if(m.method==='session/request_permission'){sendChild({jsonrpc:'2.0',id:m.id,result:{outcome:{outcome:'cancelled'}}});return;}
  sendParent(m);
 }catch{process.stderr.write('treasury: ignored non-protocol output\n');}
});
for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>child.kill(sig));
child.on('error',()=>process.exit(1));
child.on('exit',async code=>{await Promise.allSettled([...observers.values()].map(o=>o.close()));try{fs.unlinkSync(patchFile);}catch{}process.exit(code??1);});
