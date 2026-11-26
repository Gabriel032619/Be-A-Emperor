// Execution tool only: decisions and boundary selection belong to role prompts.
import {spawn} from 'node:child_process';
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {fileURLToPath} from 'node:url';
import {connectToDaemon} from '__CLI_ROOT__/dist/utils/client.js';
import {createPaseoApi} from '__CLI_ROOT__/node_modules/@getpaseo/client/dist/index.js';
import {selectBinding,assertAgent} from '../../services/scope.mjs';
import {query} from '__PASEO_HOME__/teams/team/history/query.mjs';
import {waitForArchive,freshnessFlags} from './compact-readiness.mjs';
import {kimiWirePath,waitForKimiCompaction} from './compact-native.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
export const sha=text=>crypto.createHash('sha256').update(text).digest('hex');
export function gate(board,a,req,actor,deferredRoot=false){
 if(!req.id||!/^[a-zA-Z0-9_-]{1,90}$/.test(req.id))throw Error('invalid maintenance id');
 if(board.agents[req.role]?.agentId!==req.agentId||a.id!==req.agentId||a.runtimeInfo?.sessionId!==req.sessionId)throw Error('role/agent/session identity mismatch');
 if(a.cwd!==board.project||a.workspaceId!==board.workspace)throw Error('wrong project/workspace');
 const parent=a.labels?.['paseo.parent-agent-id'];if(actor&&actor!==parent&&!(deferredRoot&&req.role==='lead'&&board.agents.lead?.agentId===actor&&actor===a.id&&!parent))throw Error('only original parent can compact this agent; self-send is forbidden');
 if(a.status!=='idle'||a.activeTurn||a.archivedAt||a.pendingPermissions?.length)throw Error('not an idle boundary; do not interrupt or retry blindly');
 if(req.boundaryConfirmed!==true||req.noActiveTools!==true||req.ownershipTransfer!==false||!Array.isArray(req.backgroundOperations)||!Array.isArray(req.unknownOperations)||req.unknownOperations.length)throw Error('boundary and operation inventory required; unresolved results block maintenance');
 if(req.backgroundOperations.some(x=>!x||typeof x!=='object'||!x.owner||!x.state||!x.evidence))throw Error('each background operation needs owner/state/evidence');
 if(!req.reason||!req.capsuleFile||!req.capsuleSha256||!req.historianReportFile)throw Error('missing handoff evidence');
}
export function historianApproval(report,req){
 if(report.kind!=='model_report'||report.outcome!=='completed'||report.runId!==req.runId)throw Error('historian report incomplete or wrong run');
 const text=report.report.trim();let verdict;
 try{verdict=JSON.parse(text);}catch{
  // Accept one explicit JSON verdict surrounded by commentary, never infer consent from prose.
  const blocks=[...text.matchAll(/```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```/g)];
  if(blocks.length!==1)throw Error('historian must return one documented JSON verdict');
  try{verdict=JSON.parse(blocks[0][1]);}catch{throw Error('historian must return the documented JSON verdict');}
 }

 if(Array.isArray(verdict?.verdicts)){
  const matches=verdict.verdicts.filter(v=>v?.agentId===req.agentId&&v?.sessionId===req.sessionId&&v?.capsuleSha256===req.capsuleSha256);
  if(matches.length!==1)throw Error('historian batch must contain exactly one matching handoff');
  verdict=matches[0];
 }
 if(verdict.decision!=='ready_for_in_place_compaction'||verdict.agentId!==req.agentId||verdict.sessionId!==req.sessionId||verdict.capsuleSha256!==req.capsuleSha256||!Array.isArray(verdict.evidenceRecordIds)||!verdict.evidenceRecordIds.length||!Array.isArray(verdict.missing)||verdict.missing.length)throw Error('historian has not verified this exact handoff');
 return verdict;
}
export async function main(argv=process.argv.slice(2)){
 const [action,file]=argv;if(!['run','defer-root','_deferred-root'].includes(action)||!file)throw Error('Usage: node compact.mjs run|defer-root /absolute/request.json');
 const req=read(file);if(!/^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(req.runId))throw Error('invalid run');
 const runDir=path.join(root,'runs',req.runId),board=read(path.join(runDir,'state.json'));
 if(action==='defer-root'){
  const actor=process.env.PASEO_AGENT_ID;if(!actor||actor!==req.agentId||req.role!=='lead'||board.agents.lead?.agentId!==actor)throw Error('only current root lead may defer its own maintenance');
  const marker=path.join(runDir,'context-'+req.id+'-deferred.json');if(!/^[a-zA-Z0-9_-]{1,90}$/.test(req.id))throw Error('invalid maintenance id');
  fs.writeFileSync(marker,JSON.stringify({state:'waiting_for_own_turn_end',agentId:actor,requestSha256:sha(fs.readFileSync(file)),at:new Date().toISOString()})+'\n',{flag:'wx',mode:0o600});
  const child=spawn(process.execPath,[fileURLToPath(import.meta.url),'_deferred-root',path.resolve(file)],{detached:true,stdio:'ignore',env:{...process.env,PASEO_COMPACT_DEFERRED_SHA:sha(fs.readFileSync(file)),PASEO_COMPACT_DEFERRED_MARKER:marker}});child.unref();console.log(JSON.stringify({deferred:true,marker,notice:'finish your current turn; the executor waits for idle and rechecks all evidence'}));return;
 }
 const deferredRoot=action==='_deferred-root';if(deferredRoot&&process.env.PASEO_COMPACT_DEFERRED_SHA!==sha(fs.readFileSync(file)))throw Error('deferred request changed');
 const output=path.join(runDir,'context-'+req.id+'-receipt.json');if(fs.existsSync(output))throw Error('maintenance id already submitted; inspect its receipt, never resend blindly');
 if(!path.isAbsolute(req.capsuleFile)||sha(fs.readFileSync(req.capsuleFile))!==req.capsuleSha256)throw Error('capsule digest mismatch');
 const capsule=fs.readFileSync(req.capsuleFile,'utf8');if(capsule.length>12000||sha(capsule)!==req.capsuleSha256)throw Error('handoff capsule changed or exceeds compact input budget');
 const reportPath=fs.realpathSync(req.historianReportFile),reportsRoot=fs.realpathSync(path.join(root,'history/reports'));
 if(path.dirname(reportPath)!==reportsRoot)throw Error('use the independently archived historian report');
 const report=read(reportPath),verdict=historianApproval(report,req);
 const binding=selectBinding(root,'historian',{runId:req.runId});
 const historical=query(path.join(root,'history'),binding,'verify',{sha256:verdict.historySha256});if(!historical.verified)throw Error('historian checkpoint integrity failed');
 const c=await connectToDaemon({target:{kind:'instance',home:'__PASEO_HOME__'}}),api=createPaseoApi(c);
 try{
  const ref=api.agents.ref(req.agentId);
  if(deferredRoot){let ended=false;for(let n=0;n<12;n++){const result=await ref.waitForFinish(50000);if(result.status==='idle'){ended=true;break;}if(result.status!=='timeout')break;}if(!ended)throw Error('deferred root did not reach an idle boundary');}
  await ref.refresh();let a=ref.current();gate(board,a,req,process.env.PASEO_AGENT_ID,deferredRoot);
  const h=api.agents.ref(binding.agentId);await h.refresh();assertAgent(h.current(),binding,'historian');
  if(h.current()?.runtimeInfo?.sessionId!==report.nativeSessionId||(report.historianAgentId&&report.historianAgentId!==binding.agentId))throw Error('historian identity mismatch');
  const commands=await c.listCommands(req.agentId);if(commands.error||!commands.commands.some(x=>x.name==='compact'))throw Error('native compact not supported; parent must arrange safe session rotation');
  const readiness=await waitForArchive(async()=>{
   await ref.refresh();gate(read(path.join(runDir,'state.json')),ref.current(),req,process.env.PASEO_AGENT_ID,deferredRoot);
   const tail=await c.fetchAgentTimeline(req.agentId,{direction:'tail',limit:1,projection:'projected',timeout:15000});
   const checkpoint=query(path.join(root,'history'),binding,'checkpoint');
   const v=query(path.join(root,'history'),binding,'verify',{sha256:checkpoint.manifest.sha256});
   // The hash-verified immutable package must contain the target's actual last turn.
   // Merely comparing two stale recorder snapshots is insufficient.
   const pkg=read(checkpoint.manifest.path),head=pkg.sourceHeads?.[req.agentId];
   return {...Object.fromEntries(freshnessFlags.map(k=>[k,v[k]])),sha256:v.sha256,targetCursor:tail.endCursor,archivedCursor:head?.cursor,healthAt:v.health?.at};
  });
  await ref.refresh();a=ref.current();gate(read(path.join(runDir,'state.json')),a,req,process.env.PASEO_AGENT_ID,deferredRoot);
  const receipt={id:req.id,runId:req.runId,agentId:req.agentId,sessionId:req.sessionId,at:new Date().toISOString(),state:'submission_started',before:a.lastUsage,historySha256:readiness.sha256,readiness,historianReportFile:reportPath,capsuleFile:req.capsuleFile,capsuleSha256:req.capsuleSha256,messageId:crypto.randomUUID()};
  const save=()=>{const tmp=output+'.'+process.pid+'.tmp';fs.writeFileSync(tmp,JSON.stringify(receipt,null,2)+'\n',{mode:0o600});fs.renameSync(tmp,output);if(deferredRoot)fs.writeFileSync(process.env.PASEO_COMPACT_DEFERRED_MARKER,JSON.stringify({state:receipt.state,receipt:output,at:new Date().toISOString()})+'\n',{mode:0o600});};fs.writeFileSync(output,JSON.stringify(receipt,null,2)+'\n',{mode:0o600,flag:'wx'});
  if(sha(fs.readFileSync(req.capsuleFile))!==req.capsuleSha256)throw Error('handoff capsule changed before submission');
  const text='/compact 保留当前岗位及原生父子关系、用户最新约束、科研跑完即停、预算与不可重复操作；以续接卡 '+req.capsuleFile+' 为精简索引，旧续接卡是历史快照，已完成清单/在途状态以最近真实对话和已核验记录为准，禁止重放已完成任务。上下文数值按当前 config 的岗位策略，不沿用旧摘要门槛。保留在途后台任务及归属，不停止或重启它们，不复制全量历史。必须保留常驻上下文维护规则入口 '+root+'/treasury/usage/PROTOCOL.txt 和本 run 的 context-maintenance.json，工单结束与户部报告触发维护，维护由团队岗位自动闭环，不等用户重复提醒。\n已独立校验的短续接卡（压缩指令不会执行文件读取，故提供必要正文）：\n'+capsule;
  try{const sent=await c.sendMessage(req.agentId,text,{messageId:receipt.messageId,activeTurnBehavior:'steer'});if(sent?.accepted===false){receipt.state='rejected_without_send';receipt.error=sent.error;}else receipt.state='submitted_awaiting_native_result';}catch(e){receipt.state='delivery_unknown';receipt.error=e.message;}save();console.log(JSON.stringify({receipt:output,state:receipt.state,before:receipt.before,readiness}));
  if(receipt.state!=='submitted_awaiting_native_result')return;
  try{
   let result;for(let n=0;n<12;n++){result=await ref.waitForFinish(50000);if(result.status!=='timeout')break;}
   let background=null;if(a.provider?.includes('kimi')){
    receipt.state='submitted_awaiting_native_background_result';save();
    background=await waitForKimiCompaction(kimiWirePath(req.sessionId),receipt.at);
   }
   await ref.refresh();const after=ref.current();
   const tail=await c.fetchAgentTimeline(req.agentId,{direction:'tail',limit:30,projection:'projected',timeout:15000});
   const boundary=tail.entries?.findLast(e=>e.item?.type==='compaction'&&e.item.status==='completed'&&tail.epoch===readiness.targetCursor.epoch&&e.seqEnd>readiness.targetCursor.seq);
   receipt.after=after?.lastUsage;receipt.observedAt=new Date().toISOString();receipt.afterSessionId=after?.runtimeInfo?.sessionId;
   receipt.nativeResult=background??(boundary?{timestamp:boundary.timestamp,seqEnd:boundary.seqEnd,item:boundary.item}:null);
   receipt.state=(boundary||background?.state==='completed')&&receipt.afterSessionId===req.sessionId?'native_compaction_completed_pending_input_verification':background?.state==='cancelled'?'native_compaction_cancelled':background?.state==='running'?'submitted_awaiting_native_background_result':result?.status==='timeout'?'submitted_awaiting_native_result':'native_result_unverified';
   // A successful submission or a usage reset to zero is never final acceptance.
   receipt.nextRequestInputTokens='pending_real_request';save();
   console.log(JSON.stringify({receipt:output,state:receipt.state,after:receipt.after,nativeResult:receipt.nativeResult}));
  }catch(e){receipt.observationError=e.message;save();console.log(JSON.stringify({receipt:output,state:receipt.state,observationError:e.message}));}
 }finally{await api.dispose();await c.close();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{if(process.env.PASEO_COMPACT_DEFERRED_MARKER){const marker=process.env.PASEO_COMPACT_DEFERRED_MARKER,receiptPath=marker.replace(/-deferred\.json$/,'-receipt.json');let receipt;try{receipt=read(receiptPath);}catch{}fs.writeFileSync(marker,JSON.stringify({state:receipt?.state??'blocked_without_send',receipt:receipt?receiptPath:undefined,error:e.message,diagnostics:e.diagnostics,at:new Date().toISOString()})+'\n');}console.error(e.message);process.exitCode=1;});
