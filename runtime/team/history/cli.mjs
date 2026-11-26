#!/usr/bin/env node
import {selectBinding,readBoard,assertCaller} from '../services/scope.mjs';
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {query} from './query.mjs';
const root=path.dirname(fileURLToPath(import.meta.url));const argv=process.argv.slice(2),action=argv.shift()??'checkpoint';const args={};for(let i=0;i<argv.length;i+=2){if(!argv[i].startsWith('--')||argv[i+1]===undefined)throw Error('Use --run / --query / --record_id / --sha256 / --offset with a value');args[argv[i].slice(2)]=argv[i+1];}
if(!args.run)throw Error('Specify a bound --run; global default is disabled');const binding=selectBinding(path.dirname(root),'historian',{runId:args.run});assertCaller(readBoard(path.dirname(root),args.run),process.env.PASEO_AGENT_ID,path.dirname(root));
if(action==='restore'){const c=query(root,binding,'checkpoint');const v=query(root,binding,'verify',{sha256:c.manifest.sha256});console.log(JSON.stringify({checkpoint:c,verification:v,readyForReadOnlyRecovery:v.verified&&v.isLatest&&v.liveBoardMatches&&v.sourceHeadsCurrent&&v.liveConnected,readyForExecution:false},null,2));}
else console.log(JSON.stringify(query(root,binding,action,args),null,2));
