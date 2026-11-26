import {spawn,type ChildProcess} from 'node:child_process';
export function start(){
 let child:ChildProcess|undefined,stopped=false,timer:ReturnType<typeof setTimeout>|undefined;
 const launch=()=>{
  if(stopped)return;
  child=spawn('__NODE_BIN__',['__PASEO_HOME__/teams/team/watchdog/service.mjs'],{stdio:['ignore','pipe','pipe'],env:{...process.env}});
  child.stdout?.on('data',()=>console.log('East Depot watchdog online'));
  child.stderr?.on('data',()=>console.error('Watchdog diagnostic; inspect local HEALTH.json'));
  child.on('error',()=>console.error('Watchdog launch failed'));
  child.on('exit',()=>{if(!stopped)timer=setTimeout(launch,5000);});
 };launch();
 return()=>{stopped=true;if(timer)clearTimeout(timer);child?.kill('SIGTERM');};
}
