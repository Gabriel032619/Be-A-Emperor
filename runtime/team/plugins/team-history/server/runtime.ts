import {spawn,type ChildProcess} from 'node:child_process';
export function start(){
 let child:ChildProcess|undefined;let stopped=false;let timer:ReturnType<typeof setTimeout>|undefined;
 const launch=()=>{
  if(stopped)return;
  child=spawn('__NODE_BIN__',['__PASEO_HOME__/teams/team/history/recorder.mjs','--run'],{stdio:['ignore','pipe','pipe'],env:{...process.env}});
  child.stdout?.on('data',(data:Buffer)=>{console.log(String(data).trim());});
  child.stderr?.on('data',()=>{console.error('history recorder diagnostic; inspect dedicated archive health if unavailable');});
  child.on('error',()=>{console.error('history recorder could not start');});
  child.on('exit',()=>{if(!stopped)timer=setTimeout(launch,5000);});
 };launch();
 return ()=>{stopped=true;if(timer)clearTimeout(timer);child?.kill('SIGTERM');};
}
