import path from 'node:path';import {fileURLToPath} from 'node:url';
import {selectBinding,readBoard,assertCaller} from './scope.mjs';import {ensureServices} from './enroll.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const [action,...argv]=process.argv.slice(2),args={};for(let i=0;i<argv.length;i+=2){if(!argv[i].startsWith('--')||argv[i+1]===undefined)throw Error('Use --run ID and --role ROLE');args[argv[i].slice(2)]=argv[i+1];}
if(!args.run)throw Error('--run is required; global singleton fallback is disabled');
assertCaller(readBoard(root,args.run),process.env.PASEO_AGENT_ID,root);
if(action==='resolve')console.log(JSON.stringify(selectBinding(root,args.role??'historian',{runId:args.run}),null,2));
else if(action==='ensure'){
 const {connectToDaemon}=await import('__CLI_ROOT__/dist/utils/client.js');
 const {createPaseoApi}=await import('__CLI_ROOT__/node_modules/@getpaseo/client/dist/index.js');
 const c=await connectToDaemon({target:{kind:'instance',home:'__PASEO_HOME__'}}),api=createPaseoApi(c);
 try{console.log(JSON.stringify(await ensureServices(api,root,args.run,args.role?[args.role]:undefined),null,2));}finally{await api.dispose();await c.close();}
}else throw Error('Use resolve or ensure');
