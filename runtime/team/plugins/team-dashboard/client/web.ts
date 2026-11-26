import {Platform} from 'react-native';
declare const localStorage:{getItem(key:string):string|null;setItem(key:string,value:string):void};
const memory=new Set<string>();
const key=(host:string,run:string,step:string)=>'team-dashboard-auto-v1:'+host+':'+run+':'+step;
export function opened(host:string,run:string,step:string){const k=key(host,run,step);if(memory.has(k))return true;try{return Platform.OS==='web'&&localStorage.getItem(k)==='1';}catch{return false;}}
export function markOpened(host:string,run:string,step:string){const k=key(host,run,step);memory.add(k);try{if(Platform.OS==='web')localStorage.setItem(k,'1');}catch{}}
