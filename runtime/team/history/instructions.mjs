import fs from 'node:fs';import path from 'node:path';import {atomic,hash,now} from './archive.mjs';
export function preparePrompt(root,params,requestId,versions,snapshot){
 atomic(path.join(root,'query-turns',hash(params.sessionId)+'.json'),JSON.stringify({turn:String(requestId),at:now()})+'\n');
 const role=fs.readFileSync(path.join(root,'../roles/historian.txt'),'utf8'),version=hash(role);
 const nativeCommand=(params.prompt??[]).some(x=>x.type==='text'&&/^\/(compact|clear)(?:\s|$)/.test(x.text.trim()));
 if(nativeCommand){versions.delete(params.sessionId);return params;}
 const instructions=versions.get(params.sessionId)===version?'复用已加载的史官只读岗位规则；每轮先看精简checkpoint，再按任务检索，证据不足明确缺口。':role;versions.set(params.sessionId,version);
 return {...params,prompt:[{type:'text',text:instructions+'\n书库版本 local-fts5-v1；每轮检索/原文回传上限8000字符（非精确token数）。\n档案入口状态：'+JSON.stringify(snapshot)},...(params.prompt??[])]};
}
