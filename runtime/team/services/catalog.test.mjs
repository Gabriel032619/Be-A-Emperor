import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {Readable,Writable} from 'node:stream';
import {serviceModels,catalogResponder,serveCatalogIfUnbound} from './catalog.mjs';
function fixture(){
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'team-catalog-')),root=path.join(home,'teams/team');fs.mkdirSync(root,{recursive:true});
 const employees={},profiles=[],providers={};
 for(const role of ['sentinel','historian','treasury','resources']){
  const provider=`team-${role}-deepseek`,model=JSON.stringify(['paseo-deepseek',role+'-current']);
  employees[role]={profileId:role,launch:{provider,model:'stale'},connection:{secretRef:'must-not-read'}};
  profiles.push({id:role,provider,model});providers[provider]={additionalModels:[{id:model},{id:'alternative',label:'Alternative'}]};
 }
 fs.writeFileSync(path.join(root,'config.json'),JSON.stringify({employees}));
 fs.writeFileSync(path.join(home,'config.json'),JSON.stringify({daemon:{agentProfiles:profiles},agents:{providers}}));
 return {root,close:()=>fs.rmSync(home,{recursive:true,force:true})};
}
test('unbound provider discovery returns each live role model, without secrets or bindings',()=>{
 const f=fixture();try{for(const role of ['sentinel','historian','treasury','resources']){
  const models=serviceModels(f.root,role);assert.equal(models.currentModelId,JSON.stringify(['paseo-deepseek',role+'-current']));
  assert.equal(models.availableModels.length,2);assert.equal(models.availableModels[0].name,role+'-current');
  assert.ok(!JSON.stringify(models).includes('must-not-read'));
 }}finally{f.close();}
});
test('catalog session permits metadata only, never prompts or existing session access',()=>{
 const f=fixture();try{
  const respond=catalogResponder(f.root,'sentinel');assert.equal(respond({id:1,method:'initialize'}).result.protocolVersion,1);
  const s=respond({id:2,method:'session/new',params:{cwd:'/unbound-project'}}).result;assert.ok(s.sessionId);assert.ok(s.models.availableModels.length);
  for(const method of ['session/prompt','session/load','session/resume','session/set_model','tools/call'])assert.equal(respond({id:3,method,params:{sessionId:s.sessionId}}).error.code,-32602);
  assert.deepEqual(respond({id:4,method:'session/list'}).result,{sessions:[]});
  assert.equal(respond({method:'session/cancel',params:{sessionId:s.sessionId}}),null);
  assert.deepEqual(respond({id:5,method:'session/close',params:{sessionId:s.sessionId}}).result,{});
 }finally{f.close();}
});
test('real agent identities always pass through to strict scoped launcher',async()=>{
 const used=await serveCatalogIfUnbound('/missing','sentinel',{env:{PASEO_AGENT_ID:'real-agent'}});assert.equal(used,false);
});
test('stdio catalog terminates on EOF and reports bad input without hanging',async()=>{
 const f=fixture();try{let output='';
  const input=Readable.from(['bad-json\n',JSON.stringify({id:1,method:'session/new'})+'\n']);
  const used=await serveCatalogIfUnbound(f.root,'sentinel',{env:{},input,output:new Writable({write(chunk,_encoding,next){output+=chunk;next();}})});
  const rows=output.trim().split('\n').map(JSON.parse);assert.equal(used,true);assert.equal(rows[0].error.code,-32700);assert.ok(rows[1].result.models);
 }finally{f.close();}
});
