import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {pathToFileURL} from 'node:url';
test('DeepSeek receives exactly three scoped tools, with settings writes blocked in automatic review turns',async t=>{
 const h=fs.mkdtempSync(path.join(os.tmpdir(),'treasury-guard-'));t.after(()=>fs.rmSync(h,{recursive:true,force:true}));for(const f of ['guard.mjs','settings.mjs'])fs.copyFileSync(new URL(f,import.meta.url),path.join(h,f));fs.writeFileSync(path.join(h,'config.json'),'{}');
 const plugin=await import(pathToFileURL(path.join(h,'guard.mjs'))),tools=new Map();let guard,onCreate,restriction;
 plugin.apply({tools:{register:d=>tools.set(d.name,d),guard:f=>{guard=f;}},on:(_event,f)=>{onCreate=f;}});
 onCreate({agent:{id:'fixture',ctx:{tools:{restrict:x=>{restriction=x;},definitions:()=>[...tools.values()]}}}});
 assert.deepEqual(restriction.allow,['get_treasury_settings','set_treasury_alert','get_treasury_usage']);assert.equal(guard({name:'get_treasury_settings'}),undefined);assert.ok(guard({name:'bash'}));assert.equal(tools.size,3);
 const exec={agent:{id:'fixture'}},set=tools.get('set_treasury_alert');await assert.rejects(set.execute({thresholdCny:80,expectedRevision:0},exec),/普通对话/);
 fs.mkdirSync(path.join(h,'turn-access'));fs.writeFileSync(path.join(h,'turn-access/fixture.json'),JSON.stringify({pid:process.pid,allowSettings:true}));
 const result=JSON.parse(await set.execute({thresholdCny:80,expectedRevision:0},exec));assert.equal(result.thresholdCny,80);assert.equal(JSON.parse(await tools.get('get_treasury_settings').execute({},exec)).revision,1);
 fs.writeFileSync(path.join(h,'turn-access/fixture.json'),JSON.stringify({pid:process.pid,allowSettings:false}));await assert.rejects(set.execute({enabled:false,expectedRevision:1},exec),/普通对话/);
});
