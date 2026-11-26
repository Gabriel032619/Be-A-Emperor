import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createQuotaReader,normalizeQuota,REFRESH_MS} from './quota.mjs';
import {money,REFRESH_MS as CLIENT_REFRESH_MS} from './public/quota.js';
const payload=()=>({quota_per_unit:500000,currency:{type:'CNY',symbol:'¥',usd_rate:7},
 member:{remain_quota:15000000,unlimited_quota:false,name:'private-name',token_id:42,synced_at:1795650000},
 day:{date:'2026-11-26',base_quota:50000000,added_quota:0},settled_usage_quota:35000000});
function fixture(t,fetchImpl){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'team-quota-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'shared.json');const write=key=>fs.writeFileSync(file,JSON.stringify({apiKey:key,apiBaseUrl:'https://gateway.example.invalid/v1'}));
 write('test-key-PRIVATE');let time=0;const reader=createQuotaReader({configPath:file,fetchImpl,now:()=>time});
 return {reader,write,file,advance:ms=>{time+=ms;}};}
test('matches manager currency conversion and daily fields, with a two-minute interval',()=>{
 const result=normalizeQuota(payload());assert.equal(result.remaining,210);assert.equal(result.todayTotal,700);assert.equal(result.settledUsage,490);assert.equal(result.remainingPercent,30);
 assert.equal(money(result.remaining,result.currency),'¥210.00');assert.equal(REFRESH_MS,120000);assert.equal(CLIENT_REFRESH_MS,REFRESH_MS);
 assert.doesNotMatch(JSON.stringify(result),/private-name|token_id|member/);
 const unlimited=payload();unlimited.member.unlimited_quota=true;assert.equal(normalizeQuota(unlimited).remainingPercent,null);
 const bad=payload();bad.quota_per_unit=0;assert.throws(()=>normalizeQuota(bad));
 assert.equal(money(null,result.currency),'—');assert.equal(money(-1,result.currency),'−¥1.00');
});
test('one request serves concurrent readers; cache and manual refresh are bounded',async t=>{
 let count=0;const f=fixture(t,async(url,options)=>{count++;assert.equal(url,'https://gateway.example.invalid/quota_manager/api/v1/quota');
  assert.equal(options.headers.Authorization,'Bearer test-key-PRIVATE');assert.equal(options.method,'GET');assert.equal(options.redirect,'error');return Response.json(payload());});
 const rows=await Promise.all(Array.from({length:12},()=>f.reader.read()));assert.equal(count,1);assert.equal(rows[0].status,'ok');
 assert.doesNotMatch(JSON.stringify(rows),/test-key|PRIVATE|private-name|Bearer/);
 await f.reader.read({force:true});assert.equal(count,1);f.advance(6000);await f.reader.read({force:true});assert.equal(count,2);
 f.advance(119000);await f.reader.read();assert.equal(count,2);f.advance(1000);await f.reader.read();assert.equal(count,3);
});
test('upstream failure retains dated last success and never exposes upstream error text',async t=>{
 let failure=false;const f=fixture(t,async()=>failure?new Response('secret echoed: test-key-PRIVATE',{status:403}):Response.json(payload()));
 const first=await f.reader.read();failure=true;f.advance(120001);const next=await f.reader.read();
 assert.equal(next.status,'stale');assert.equal(next.remaining,210);assert.equal(next.checkedAt,first.checkedAt);assert.equal(next.error.httpStatus,403);
 assert.doesNotMatch(JSON.stringify(next),/test-key|PRIVATE|secret echoed/);
});
test('key rotation clears previous balance, including in-flight results',async t=>{
 let resolve;const f=fixture(t,()=>new Promise(r=>{resolve=r;}));
 const old=f.reader.read();f.write('new-PRIVATE-key');resolve(Response.json(payload()));const result=await old;
 assert.equal(result.error.code,'configuration_changed');assert.equal(result.remaining,undefined);
 const fresh=f.reader.read();resolve(new Response('no access',{status:401}));const failed=await fresh;
 assert.equal(failed.status,'error');assert.equal(failed.remaining,undefined);
});
test('invalid config and origin mismatch prevent transmission',async t=>{
 let count=0;const f=fixture(t,async()=>{count++;return Response.json(payload());});
 fs.writeFileSync(f.file,JSON.stringify({apiKey:'test-key-PRIVATE',apiBaseUrl:'https://other.example/v1'}));
 assert.equal((await f.reader.read()).error.code,'configuration');assert.equal(count,0);
 fs.writeFileSync(f.file,'bad json test-key-PRIVATE');assert.equal((await f.reader.read()).remaining,undefined);assert.equal(count,0);
});
