import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';
import {pipeline} from 'node:stream/promises';
import {Readable} from 'node:stream';
import {atomic,read} from './core.mjs';
import {resolveRoute,activeConnection,markExhausted,quotaExhausted} from './failover.mjs';

const directory=root=>path.join(root,'configuration','key-router');
const same=(a,b)=>typeof a==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
function secret(root){const dir=directory(root),file=path.join(dir,'session.key');fs.mkdirSync(dir,{recursive:true,mode:0o700});try{fs.writeFileSync(file,crypto.randomBytes(32).toString('hex'),{mode:0o600,flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;}return fs.readFileSync(file,'utf8').trim();}
export const routeToken=(key,route)=>crypto.createHmac('sha256',key).update(route).digest('hex');
async function buffer(stream,max){const chunks=[];let size=0;for await(const chunk of stream){size+=chunk.length;if(size>max)throw Error('payload_limit');chunks.push(chunk);}return Buffer.concat(chunks);}
function reply(res,status,code){if(res.headersSent)return res.destroy();res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify({error:{type:code,message:code}}));}
const forwarded=['content-type','accept','anthropic-version','anthropic-beta','x-goog-api-client','openai-beta','idempotency-key'];

export function createKeyRouter({root,key=secret(root),fetchImpl=fetch}={}){
 const server=http.createServer(async(req,res)=>{
  const abort=new AbortController();res.on('close',()=>{if(!res.writableEnded)abort.abort();});
  try{
   if(req.headers.origin||req.headers.host!==`127.0.0.1:${server.address().port}`)return reply(res,403,'local_requests_only');
   const url=new URL(req.url,'http://127.0.0.1'),bearer=req.headers.authorization?.replace(/^Bearer /i,'');
   if(url.pathname==='/health'&&req.method==='GET'){if(!same(bearer,key))return reply(res,401,'unauthorized');res.end(JSON.stringify({ok:true,protocol:1}));return;}
   const match=url.pathname.match(/^\/relay\/([a-zA-Z0-9_-]+)(\/.*)?$/);if(!match)return reply(res,404,'unknown_route');
   if(!['POST','GET'].includes(req.method))return reply(res,405,'method_not_allowed');
   const route=match[1],auth=bearer??req.headers['x-api-key']??req.headers['x-goog-api-key']??url.searchParams.get('key');
   if(!same(auth,routeToken(key,route)))return reply(res,401,'unauthorized');
   const connection=resolveRoute(root,route),base=new URL(connection.baseUrl);
   if(!['http:','https:'].includes(base.protocol)||base.username||base.password)throw Error('invalid_connection');
   const target=new URL(base.origin);target.pathname=match[2]??'/';target.search=url.search;
   const payload=req.method==='POST'?await buffer(req,64*1024*1024):undefined;
   let slot=activeConnection(root,connection).activeKey;
   for(let attempt=0;attempt<2;attempt++){
    const apiKey=slot==='backup'?connection.backupApiKey:connection.apiKey;if(!apiKey)return reply(res,503,'key_not_configured');
    const headers={};for(const h of forwarded)if(req.headers[h])headers[h]=req.headers[h];
    if(req.headers.authorization)headers.authorization='Bearer '+apiKey;
    if(req.headers['x-api-key'])headers['x-api-key']=apiKey;
    if(req.headers['x-goog-api-key'])headers['x-goog-api-key']=apiKey;
    if(target.searchParams.has('key'))target.searchParams.set('key',apiKey);
    const upstream=await fetchImpl(target,{method:req.method,headers,body:payload,redirect:'error',signal:abort.signal});
    const type=upstream.headers.get('content-type')??'';
    if(!upstream.ok){
     // Only an explicit, complete JSON rejection is safe to replay; never replay an interrupted stream.
     let denied=false;
     if(/application\/json/i.test(type)&&upstream.body){const bytes=await buffer(Readable.fromWeb(upstream.body),1024*1024);try{denied=quotaExhausted(upstream.status,JSON.parse(bytes));}catch{}}
     else await upstream.body?.cancel();
     if(denied){markExhausted(root,connection,slot);if(slot==='primary'&&connection.backupApiKey&&connection.backupEnabled!==false&&attempt===0){slot='backup';continue;}}
     return reply(res,upstream.status,denied?(slot==='backup'?'backup_quota_exhausted':'primary_quota_exhausted'):'upstream_rejected');
    }
    // Forward bytes as they arrive. No buffering, parsing or retries after successful response headers.
    const outputHeaders={'content-type':type||'application/octet-stream','cache-control':'no-store'};
    if(upstream.headers.has('retry-after'))outputHeaders['retry-after']=upstream.headers.get('retry-after');
    res.writeHead(upstream.status,outputHeaders);res.flushHeaders();
    if(upstream.body)await pipeline(Readable.fromWeb(upstream.body),res);else res.end();return;
   }
  }catch{if(!res.destroyed)reply(res,502,'key_router_unavailable');}
 });
 server.requestTimeout=0;
 return server;
}

async function healthy(root){try{const runtime=read(path.join(directory(root),'runtime.json'));if(!Number.isInteger(runtime.port)||runtime.port<1||runtime.port>65535)return null;const response=await fetch(`http://127.0.0.1:${runtime.port}/health`,{headers:{authorization:'Bearer '+secret(root)},signal:AbortSignal.timeout(700),redirect:'error'});return response.ok&&(await response.json()).protocol===1?runtime:null;}catch{return null;}}
const pending=new Map();
export async function ensureRouter(root){
 if(pending.has(root))return pending.get(root);
 const job=(async()=>{let runtime=await healthy(root);if(runtime)return runtime;secret(root);
  const child=spawn(process.execPath,[fileURLToPath(import.meta.url),'--serve',root],{detached:true,stdio:'ignore',env:{...process.env}});child.on('error',()=>{});child.unref();
  for(let i=0;i<50;i++){await new Promise(r=>setTimeout(r,100));runtime=await healthy(root);if(runtime)return runtime;}
  throw Error('本地备用 Key 转发服务启动失败；未启动员工，请检查本机服务');
 })().finally(()=>pending.delete(root));pending.set(root,job);return job;
}
export async function launchConnection(root,route,connection){
 if(!connection.backupApiKey||connection.backupEnabled===false)return connection;
 const runtime=await ensureRouter(root),url=new URL(connection.baseUrl);
 return {...connection,baseUrl:`http://127.0.0.1:${runtime.port}/relay/${route}${url.pathname.replace(/\/$/,'')}`,apiKey:routeToken(secret(root),route)};
}
export async function maintainRouter(root){if(fs.existsSync(path.join(directory(root),'runtime.json')))await ensureRouter(root);}

async function serve(root){
 const dir=directory(root);secret(root);const lock=path.join(dir,'service.lock');
 if(fs.existsSync(lock)){try{process.kill(read(lock).pid,0);return;}catch(e){if(e.code!=='ESRCH')return;fs.unlinkSync(lock);}}
 try{fs.writeFileSync(lock,JSON.stringify({pid:process.pid}),{flag:'wx',mode:0o600});}catch{return;}
 try{let port=0;try{port=read(path.join(dir,'runtime.json')).port;}catch{}const server=createKeyRouter({root});server.listen(port,'127.0.0.1');await once(server,'listening');atomic(path.join(dir,'runtime.json'),{pid:process.pid,port:server.address().port,startedAt:new Date().toISOString()});
  const stop=()=>{server.close(()=>{try{fs.unlinkSync(lock);}catch{}process.exit();});setTimeout(()=>process.exit(),10000).unref();};process.on('SIGTERM',stop);process.on('SIGINT',stop);
 }catch{try{fs.unlinkSync(lock);}catch{}process.exitCode=1;}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)&&process.argv[2]==='--serve')await serve(path.resolve(process.argv[3]));
