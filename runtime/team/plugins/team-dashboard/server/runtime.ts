import path from 'node:path';
import {spawn,type ChildProcess} from 'node:child_process';
export function start(){
 const root='__PASEO_HOME__/teams/team';
 const loadModule=new Function('url','return import(url)') as (url:string)=>Promise<any>;
 const maintain=()=>loadModule('file://'+path.join(root,'configuration','key-router.mjs')).then(m=>m.maintainRouter(root)).catch(()=>console.error('key router unavailable'));
 void maintain();const monitor=setInterval(()=>void maintain(),5000);
let child:ChildProcess|undefined;let stopped=false;let timer:ReturnType<typeof setTimeout>|undefined;const launch=()=>{if(stopped)return;child=spawn('__NODE_BIN__',['__PASEO_HOME__/teams/team/dashboard/server.mjs','--run'],{stdio:['ignore','pipe','pipe'],env:{...process.env}});child.stdout?.on('data',(b:Buffer)=>console.log(String(b).trim()));child.stderr?.on('data',()=>console.error('dashboard service diagnostic; inspect local service and plugin status'));child.on('error',()=>console.error('dashboard service launch failed'));child.on('exit',()=>{if(!stopped)timer=setTimeout(launch,5000);});};launch();return ()=>{clearInterval(monitor);stopped=true;if(timer)clearTimeout(timer);child?.kill('SIGTERM');};}
