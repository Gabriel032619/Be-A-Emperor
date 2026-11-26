#!/usr/bin/env node
import fs from 'node:fs';import path from 'node:path';
import {connectToDaemon} from '__CLI_ROOT__/dist/utils/client.js';
import {createPaseoApi} from '__CLI_ROOT__/node_modules/@getpaseo/client/dist/index.js';
import {ROOT,validId,read,runInfo,checkActor,createJob,rosterFile} from './core.mjs';import {ensureRoster} from './roster.mjs';
const args=process.argv.slice(2),cmd=args.shift(),o={};for(let i=0;i<args.length;i+=2){if(!args[i].startsWith('--')||args[i+1]===undefined)throw Error('Expected --key value');o[args[i].slice(2)]=args[i+1];}
if(cmd==='start'){if(!o.run||!o.brief||!o.id)throw Error('start --run RUN --id UNIQUE_ID --brief JSON_FILE');const j=createJob(o.run,read(path.resolve(o.brief)),{id:o.id,mode:o.mode??'review'});console.log(JSON.stringify({id:j.id,status:j.status,path:`${ROOT}/review/jobs/${j.id}`,notice:'同 ID 不重复派发。三阶段完成后自动回报丞相；丞相忙时等其回合结束。'}));}
else if(cmd==='status'){if(o.id)console.log(JSON.stringify(read(`${ROOT}/review/jobs/${validId(o.id)}/job.json`),null,2));else if(o.run){const roster=fs.existsSync(rosterFile(o.run))?read(rosterFile(o.run)):null;const jobs=fs.readdirSync(`${ROOT}/review/jobs`).filter(n=>fs.existsSync(`${ROOT}/review/jobs/${n}/job.json`)).map(n=>read(`${ROOT}/review/jobs/${n}/job.json`)).filter(j=>j.runId===o.run).map(j=>({id:j.id,status:j.status,round:j.round,error:j.error,report:j.reportPath}));console.log(JSON.stringify({roster,jobs},null,2));}else throw Error('status requires --id or --run');}
else if(cmd==='ensure'){const s=runInfo(o.run);checkActor(s);const c=await connectToDaemon({target:{kind:'instance',home:'__PASEO_HOME__'}});try{const r=await ensureRoster(createPaseoApi(c),o.run);console.log(JSON.stringify(r,null,2));}finally{await c.close();}}
else throw Error('Commands: ensure, start, status');
