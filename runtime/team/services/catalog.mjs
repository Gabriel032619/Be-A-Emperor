// Paseo probes ACP providers without an agent identity. Return only model
// metadata: never start a harness, bind a project, read history, or call an API.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {randomUUID} from 'node:crypto';

export function serviceModels(root,role){
 if(!['sentinel','historian','treasury','resources'].includes(role))throw Error('Unknown service role');
 const config=JSON.parse(fs.readFileSync(path.join(root,'config.json'),'utf8'));
 const paseo=JSON.parse(fs.readFileSync(path.resolve(root,'../..','config.json'),'utf8'));
 const employee=config.employees?.[role];
 const profile=paseo.daemon?.agentProfiles?.find(p=>p.id===employee?.profileId);
 const provider=profile?.provider??employee?.launch?.provider;
 const current=profile?.model??employee?.launch?.model;
 if(!current||!provider)throw Error('Service model is not configured');
 const entries=[{id:current},...(paseo.agents?.providers?.[provider]?.additionalModels??[])];
 const models=new Map();
 for(const entry of entries){
  if(typeof entry.id!=='string'||!entry.id)continue;
  let name=entry.label??entry.id;
  try{const value=JSON.parse(entry.id);if(Array.isArray(value)&&typeof value[1]==='string')name=value[1];}catch{}
  if(!models.has(entry.id))models.set(entry.id,{modelId:entry.id,name});
 }
 return {currentModelId:current,availableModels:[...models.values()]};
}

export function catalogResponder(root,role){
 const sessions=new Set();
 return message=>{
  if(message.id===undefined)return null;
  const response={jsonrpc:'2.0',id:message.id};
  try{
   switch(message.method){
    case 'initialize':return {...response,result:{protocolVersion:1,agentInfo:{name:'team-service-catalog',version:'1'},agentCapabilities:{sessionCapabilities:{close:{}}},authMethods:[]}};
    case 'session/new':{
     const models=serviceModels(root,role),sessionId=randomUUID();sessions.add(sessionId);
     return {...response,result:{sessionId,models}};
    }
    case 'session/close':sessions.delete(message.params?.sessionId);return {...response,result:{}};
    case 'session/list':return {...response,result:{sessions:[]}};
    default:return {...response,error:{code:-32602,message:'模型目录探测不能执行任务或读取会话；业务请求必须使用已绑定的员工 ID。'}};
   }
  }catch{return {...response,error:{code:-32603,message:'团队员工模型配置不可读，请检查该岗位的模型配置。'}};}
 };
}

export async function serveCatalogIfUnbound(root,role,{env=process.env,input=process.stdin,output=process.stdout}={}){
 if(env.PASEO_AGENT_ID)return false;
 const respond=catalogResponder(root,role);
 for await(const line of readline.createInterface({input})){
  try{const response=respond(JSON.parse(line));if(response)output.write(JSON.stringify(response)+'\n');}
  catch{output.write(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid JSON'}})+'\n');}
 }
 return true;
}
