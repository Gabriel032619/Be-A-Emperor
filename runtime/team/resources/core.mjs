import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {selectBinding,readBoard,assertCaller} from '../services/scope.mjs';
export function query(root,runId,action,args={}){
 if(!['list','check','report','read_notes','register_notes'].includes(action))throw Error('Only redacted catalog actions are exposed to the steward');
 selectBinding(root,'resources',{runId});assertCaller(readBoard(root,runId),process.env.PASEO_AGENT_ID,root);
 try{return JSON.parse(execFileSync('__PYTHON_BIN__',[path.join(root,'resources/store.py'),root],{input:JSON.stringify({runId,action,args}),encoding:'utf8',maxBuffer:512*1024,stdio:['pipe','pipe','pipe']}));}
 catch{throw Error('资源请求被拒绝；请核对本 run、资源编号和私密文件权限。');}
}
