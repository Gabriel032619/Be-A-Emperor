import test from 'node:test';import assert from 'node:assert/strict';
import {deepseekQuota} from './channels.mjs';import {withTeamConnection} from '../configuration/runtime.mjs';
test('official balance uses explicit currency and rejects malformed data',()=>{
 const body={is_available:true,balance_infos:[{currency:'CNY',total_balance:'49.91',granted_balance:'0',topped_up_balance:'49.91'}]};assert.equal(deepseekQuota(body).remaining,49.91);assert.equal(deepseekQuota(body).currency.type,'CNY');assert.equal(deepseekQuota({...body,balance_infos:[{currency:'USD',total_balance:'1.25'}]}).currency.type,'USD');
 for(const value of ['',null,'NaN','Infinity'])assert.throws(()=>deepseekQuota({...body,balance_infos:[{currency:'CNY',total_balance:value}]}));assert.throws(()=>deepseekQuota({}));
});
test('reload offers the configured model while keeping existing session model selectable',()=>{
 const shared={models:{deepseek:['old-model']},apiKey:'fixture-key',apiBaseUrl:'https://gateway.example.invalid'};
 const c=withTeamConnection(shared,'deepseek',{PASEO_TEAM_ROLE:'writer',PASEO_TEAM_HARNESS:'deepseek',PASEO_TEAM_API_URL:'https://api.deepseek.com',PASEO_TEAM_API_KEY:'fixture-official-key',PASEO_TEAM_MODEL:'old-model',PASEO_TEAM_CONFIGURED_MODEL:'deepseek-flash'});
 assert.deepEqual(c.models.deepseek,['old-model','deepseek-flash']);assert.equal(c.apiBaseUrl,'https://api.deepseek.com');assert.equal(c.apiKey,'fixture-official-key');
});
