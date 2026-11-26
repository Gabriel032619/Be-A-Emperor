import {selectBinding,assertPromptScope} from '../services/scope.mjs';
import {serveCatalogIfUnbound} from '../services/catalog.mjs';
import {preparePrompt} from './instructions.mjs';
import {withTeamConnection} from '__PASEO_HOME__/teams/team/configuration/runtime.mjs';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {spawn} from 'node:child_process';
import {query} from './query.mjs';
import {scrub,atomic,hash,now} from './archive.mjs';
const root=path.dirname(new URL(import.meta.url).pathname);
if(await serveCatalogIfUnbound(path.dirname(root),'historian'))process.exit(0);
const shared=withTeamConnection(JSON.parse(fs.readFileSync('__PASEO_HOME__/shared-api.json','utf8')),'deepseek');
if(!shared.models?.deepseek?.length||!shared.apiKey)throw Error('DeepSeek 共享凭据未配置');
const dshHome=path.join(root,'deepseek-home');fs.mkdirSync(dshHome,{recursive:true,mode:0o700});
const selection={provider:'paseo-deepseek',model:shared.models.deepseek[0]};
const patch=[
 {id:'llm-pi-ai',config:{providers:{'paseo-deepseek':{displayName:'Paseo 统一网关 · DeepSeek',apiKeyEnv:'PASEO_SHARED_API_KEY',api:'openai-completions',baseURL:shared.apiBaseUrl.replace(/\/$/,''),compat:{supportsDeveloperRole:false,maxTokensField:'max_tokens',thinkingFormat:'deepseek'},defaultContextWindow:128000,defaultMaxTokens:8192,models:shared.models.deepseek.map(id=>({id,name:id,reasoningEfforts:{off:null,high:'high',max:'max'}}))}}}},
 {id:'agent-default-model',config:selection},{id:'acp',config:selection},
 {id:'agent-instructions',disabled:true},{id:'skill-filesystem',disabled:true},
 {insert:[{id:'historian-readonly',name:path.join(root,'guard.mjs')}]}
];
const patchFile=path.join(dshHome,'historian.patch.'+process.pid+'.json');fs.writeFileSync(patchFile,JSON.stringify(patch),{mode:0o600});
const child=spawn('__NODE_BIN__',['__PASEO_HOME__/integrations/deepseek-harness/node_modules/@deepseek-ai/dsh/lib/bin.js','acp','--patch',patchFile],{stdio:['pipe','pipe','inherit'],env:{...process.env,DSH_HOME:dshHome,PASEO_SHARED_API_KEY:shared.apiKey,DSH_TELEMETRY_MODE:'DISABLED'}});
const roleVersions=new Map();
const sessions=new Map();const pending=new Map();const prompts=new Map();const reportTexts=new Map();const initRequests=new Set();
function guarded(nativeId){try{const rows=fs.readFileSync(path.join(root,'guard-audit.jsonl'),'utf8').trim().split('\n').map(JSON.parse).filter(x=>x.pid===child.pid);return nativeId?rows.some(x=>x.event==='agent_guarded'&&x.agentId===nativeId&&x.visibleTools.length===4):rows.some(x=>x.event==='guard_installed');}catch{return false;}}
function getBinding(cwd){return selectBinding(path.dirname(root),'historian',{agentId:process.env.PASEO_AGENT_ID,cwd});}
const sendChild=m=>child.stdin.write(JSON.stringify(m)+'\n');const sendParent=m=>process.stdout.write(JSON.stringify(m)+'\n');
async function fromParent(m){
 try {
  if(m.method==='initialize')initRequests.add(m.id);
  if(['session/new','session/resume','session/load'].includes(m.method)){
   const b=getBinding(m.params.cwd);pending.set(m.id,{binding:b,nativeId:m.params.sessionId});m.params={...m.params,mcpServers:[]};
  }
  if(m.method==='session/prompt'){
   const b=sessions.get(m.params.sessionId);assertPromptScope(b,m.params.prompt);if(!b)throw Error('史官会话尚未绑定团队');
   let snapshot;try{const q=query(root,b,'checkpoint');snapshot={manifest:q.manifest,liveConnected:q.liveConnected,statistics:q.statistics};}catch{snapshot={available:false,error:'档案尚未就绪，不能声称已完成归档或交接'};}
   prompts.set(m.id,{sessionId:m.params.sessionId,binding:b,question:scrub(m.params.prompt),snapshot});reportTexts.set(m.params.sessionId,'');
   m.params=preparePrompt(root,m.params,m.id,roleVersions,snapshot);
  }
  sendChild(m);
 }catch{if(m.id!==undefined)sendParent({jsonrpc:'2.0',id:m.id,error:{code:-32602,message:'史官只允许读取已绑定团队的状态，当前请求无法处理。'}});}
}
readline.createInterface({input:process.stdin}).on('line',line=>{try{void fromParent(JSON.parse(line));}catch{}}).on('close',()=>child.kill('SIGTERM'));
readline.createInterface({input:child.stdout}).on('line',line=>{
 try{const m=JSON.parse(line);
  if(initRequests.has(m.id)){initRequests.delete(m.id);if(m.result&&!guarded()){sendParent({jsonrpc:'2.0',id:m.id,error:{code:-32603,message:'史官只读保护未加载，已拒绝启动'}});child.kill('SIGTERM');return;}}
  if(pending.has(m.id)){const entry=pending.get(m.id);pending.delete(m.id);const sid=m.result?.sessionId??entry.nativeId;if(m.result){if(!sid||!guarded(sid)){sendParent({jsonrpc:'2.0',id:m.id,error:{code:-32603,message:'史官会话只读保护未生效，已拒绝启动'}});child.kill('SIGTERM');return;}sessions.set(sid,entry.binding);}}
  if(m.method==='session/update'&&m.params?.update?.sessionUpdate==='agent_message_chunk'){const part=m.params.update.content;if(part?.type==='text')reportTexts.set(m.params.sessionId,(reportTexts.get(m.params.sessionId)??'')+part.text);}
  if(prompts.has(m.id)){const p=prompts.get(m.id);prompts.delete(m.id);const record={at:now(),runId:p.binding.runId,historianAgentId:p.binding.agentId,nativeSessionId:p.sessionId,kind:'model_report',verifiedByHistorian:false,question:p.question,handoff:p.snapshot.manifest??null,report:scrub(reportTexts.get(p.sessionId)??''),outcome:m.error?'error':'completed'};const body=JSON.stringify(record);atomic(path.join(root,'reports',Date.now()+'-'+hash(body)+'.json'),body+'\n');reportTexts.delete(p.sessionId);}
  if(m.method==='session/request_permission'){sendChild({jsonrpc:'2.0',id:m.id,result:{outcome:{outcome:'cancelled'}}});return;}
  sendParent(m);
 }catch{process.stderr.write('historian: ignored non-protocol output\n');}
});
for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>child.kill(sig));
child.on('error',()=>process.exit(1));
child.on('exit',async code=>{try{fs.unlinkSync(patchFile);}catch{}process.exit(code??1);});
