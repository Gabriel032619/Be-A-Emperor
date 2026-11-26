// Local operator imports via stdin; workers receive credentials in child env only.
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {execFileSync,spawnSync} from 'node:child_process';
import {selectBinding,readBoard,assertCaller} from '../services/scope.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
try{
 const [action,...argv]=process.argv.slice(2),args={};let command=[];
 for(let i=0;i<argv.length;i+=2){if(argv[i]==='--'){command=argv.slice(i+1);break;}if(!['--run','--id','--kind'].includes(argv[i])||!argv[i+1])throw Error();args[argv[i].slice(2)]=argv[i+1];}
 if(!['list','check','put','exec'].includes(action))throw Error();
 selectBinding(root,'resources',{runId:args.run});assertCaller(readBoard(root,args.run),process.env.PASEO_AGENT_ID,root);
 const payload=action==='put'?JSON.parse(fs.readFileSync(0,'utf8')):args;
 if(action==='put'&&process.env.PASEO_AGENT_ID)throw Error();
 const value=JSON.parse(execFileSync('__PYTHON_BIN__',[path.join(root,'resources/store.py'),root],{input:JSON.stringify({runId:args.run,action:action==='exec'?'environment':action,args:payload}),encoding:'utf8',maxBuffer:128*1024,stdio:['pipe','pipe','pipe']}));
 if(action==='exec'){
  if(!command.length)throw Error();
  const result=spawnSync(command[0],command.slice(1),{env:{...process.env,...value},encoding:'utf8',timeout:300000,maxBuffer:1024*1024,shell:false});
  // Suppress exact values (including URL/base64 encodings) if a program echoes them.
  let output=(result.stdout??'')+(result.stderr??'');
  for(const v of Object.values(value).filter(v=>v.length>=4).sort((a,b)=>b.length-a.length))for(const form of [v,encodeURIComponent(v),Buffer.from(v).toString('base64')])output=output.split(form).join('[REDACTED]');
  process.stdout.write(output);process.exitCode=result.status??1;
 }else console.log(JSON.stringify(value,null,2));
}catch{console.error('礼部资源操作失败：核对 --run、--id、输入字段及私密文件权限。凭据仅允许本机操作员通过 stdin 导入。');process.exitCode=1;}
