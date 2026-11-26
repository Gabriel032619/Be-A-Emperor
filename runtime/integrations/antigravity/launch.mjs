import fs from 'node:fs';
import { spawn } from 'node:child_process';
import {withTeamConnection} from '__PASEO_HOME__/teams/team/configuration/runtime.mjs';
const shared=withTeamConnection(JSON.parse(fs.readFileSync('__PASEO_HOME__/shared-api.json','utf8')),'antigravity');
const role=process.env.PASEO_TEAM_ROLE;
if(role&&!/^[a-z_]+$/.test(role))throw Error('Invalid Antigravity team role');
const root='__PASEO_HOME__/integrations/antigravity-home'+(role?'/team-'+role:'');
fs.mkdirSync(`${root}/antigravity-cli`,{recursive:true,mode:0o700});
const settings={modelProvider:'gemini'};
if(shared.models.antigravity?.[0])settings.model=shared.models.antigravity[0];
fs.writeFileSync(`${root}/antigravity-cli/settings.json`,JSON.stringify(settings,null,2),{mode:0o600});
const supplied=process.argv.slice(2);
const args=!supplied.length || supplied[0]==='acp'
  ? ['acp','--disable-telemetry','--gemini-dir',root,'--app-data-dir','antigravity-cli',...supplied.slice(supplied[0]==='acp'?1:0)]
  : ['--settings',JSON.stringify(settings),...(settings.model&&!supplied.some(a=>a==='--model'||a.startsWith('--model='))?['--model',settings.model]:[]),...supplied];
const child=spawn('__ANTIGRAVITY_BIN__',args,
  {stdio:'inherit',env:{...process.env,GEMINI_API_KEY:shared.apiKey,GOOGLE_GEMINI_BASE_URL:shared.apiBaseUrl.replace(/\/v1\/?$/,'')}});
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>child.kill(signal));
child.on('error',()=>{console.error('Antigravity CLI 启动失败');process.exit(1)});
child.on('exit',(code,signal)=>process.exit(code??(signal?1:0)));
