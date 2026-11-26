import {withTeamConnection} from '__PASEO_HOME__/teams/team/configuration/runtime.mjs';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const shared = withTeamConnection(JSON.parse(fs.readFileSync('__PASEO_HOME__/shared-api.json', 'utf8')), 'deepseek');
const root = '__PASEO_HOME__/integrations/deepseek-home';
const models = shared.models.deepseek;
if (!models?.length || !shared.apiKey) throw new Error('shared-api.json 缺少 DeepSeek 模型或共享凭据。');
fs.mkdirSync(root, {recursive:true, mode:0o700});
const selection = {provider:'paseo-deepseek', model:models[0]};
const patch = [
  {id:'llm-pi-ai', config:{providers:{'paseo-deepseek':{
    displayName:'Paseo 统一网关 · DeepSeek', apiKeyEnv:'PASEO_SHARED_API_KEY',
    api:'openai-completions', baseURL:shared.apiBaseUrl.replace(/\/$/, ''),
    compat:{supportsDeveloperRole:false, maxTokensField:'max_tokens', thinkingFormat:'deepseek'},
    defaultContextWindow:128000, defaultMaxTokens:8192,
    models:models.map(id=>({id,name:id,reasoningEfforts:{off:null,high:'high',max:'max'}}))
  }}}},
  {id:'agent-default-model',config:selection},
  {id:'acp',config:selection},
];
const patchFile = `${root}/paseo.patch.${process.pid}.json`;
const tmp = `${patchFile}.${process.pid}.tmp`;
fs.writeFileSync(tmp, JSON.stringify(patch,null,2), {mode:0o600,flag:'wx'});
fs.renameSync(tmp,patchFile);
const child=spawn('__NODE_BIN__',[
  '__PASEO_HOME__/integrations/deepseek-harness/node_modules/@deepseek-ai/dsh/lib/bin.js',
  'acp','--patch',patchFile
],{stdio:'inherit',env:{...process.env,DSH_HOME:root,PASEO_SHARED_API_KEY:shared.apiKey,DSH_TELEMETRY_MODE:'DISABLED'}});
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>child.kill(signal));
child.on('error',()=>{console.error('DeepSeek Harness 启动失败');process.exit(1)});
child.on('exit',(code,signal)=>process.exit(code??(signal?1:0)));
