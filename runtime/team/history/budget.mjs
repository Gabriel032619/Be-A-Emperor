import {LIMITS} from './library.mjs';
// Counts serialized tool-result characters, not falsely precise model tokens.
export class EvidenceBudget{
 constructor(){this.sessions=new Map();}
 state(session,turn){let s=this.sessions.get(session);if(!s||s.turn!==turn){s={turn,used:0,seen:new Map()};this.sessions.set(session,s);}return s;}
 run(session,turn,action,args,execute){const s=this.state(session,turn),charged=['search','read'].includes(action),key=action+':'+JSON.stringify(args??{});if(charged&&s.seen.has(key))return {alreadyRead:true,...s.seen.get(key),remainingChars:Math.max(0,LIMITS.turnEvidenceChars-s.used),instruction:'本轮已经返回该段证据，请复用，不重复读取。'};
 if(charged&&LIMITS.turnEvidenceChars-s.used<800)return {budgetExhausted:true,usedChars:s.used,limitChars:LIMITS.turnEvidenceChars,instruction:'停止扩展读取；若必要证据未核全，返回 needs_evidence 并列 recordId/offset，不得宣称完成。'};
 const result=execute();if(action==='checkpoint'){if(s.checkpoint===result.manifest?.sha256)return {unchanged:true,manifest:result.manifest,verified:result.verified,isLatest:result.isLatest,liveConnected:result.liveConnected,instruction:'同一交接包本轮已返回，请复用其关键证据入口。'};s.checkpoint=result.manifest?.sha256;}if(!charged)return result;
 while(JSON.stringify(result).length+150>LIMITS.turnEvidenceChars-s.used){if(action==='search'&&result.results?.length>1){result.nextOffset=(Number(args.offset)||0)+result.results.length-1;result.results.pop();result.budgetLimited=true;}else if(action==='read'&&typeof result.text==='string'&&result.text.length>200){result.text=result.text.slice(0,-200);result.nextOffset=result.offset+result.text.length;result.budgetLimited=true;}else return {budgetExhausted:true,usedChars:s.used,limitChars:LIMITS.turnEvidenceChars,instruction:'剩余额度不足以带回完整证据；列明缺口，不能静默截断后宣布校验完成。'};}
 const chargedChars=JSON.stringify(result).length+150;s.used+=chargedChars;result.retrievalBudget={chargedChars,usedChars:s.used,limitChars:LIMITS.turnEvidenceChars,unit:'serialized_characters'};s.seen.set(key,{recordId:result.recordId,recordIds:result.results?.map(r=>r.recordId),nextOffset:result.nextOffset});return result;
 }
}
