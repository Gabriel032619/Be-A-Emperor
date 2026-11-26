import {Platform} from 'react-native';
declare const localStorage:{getItem(key:string):string|null;setItem(key:string,value:string):void};
const memory=new Set<string>();
const key=(host:string,run:string,step:string)=>'team-dashboard-auto-v1:'+host+':'+run+':'+step;
export function opened(host:string,run:string,step:string){const k=key(host,run,step);if(memory.has(k))return true;try{return Platform.OS==='web'&&localStorage.getItem(k)==='1';}catch{return false;}}
export function markOpened(host:string,run:string,step:string){const k=key(host,run,step);memory.add(k);try{if(Platform.OS==='web')localStorage.setItem(k,'1');}catch{}}

// Paseo 0.11 native workspace route. Uses the built-in file tab, no editor surface.
declare const window:{location:{assign(url:string):void};btoa(value:string):string};
export function openResourceFile(serverId:string,workspaceId:string,filePath:string){
 if(Platform.OS!=='web')throw Error('请在 Paseo 桌面端打开资源文件');
 if(!serverId||!workspaceId||!/\/resources\/private\/[A-Za-z0-9][A-Za-z0-9._-]{0,100}\.resources\.txt$/.test(filePath))throw Error('资源文件入口无效');
 const bytes=encodeURIComponent(filePath).replace(/%([0-9A-F]{2})/g,(_match,hex)=>String.fromCharCode(parseInt(hex,16)));
 const encoded=window.btoa(bytes).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/g,'');
 window.location.assign('/h/'+encodeURIComponent(serverId)+'/workspace/'+encodeURIComponent(workspaceId)+'?open='+encodeURIComponent('file:'+encoded));
}
