import http from 'node:http';import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {fileURLToPath} from 'node:url';
import {TeamSource} from './source.mjs';
import {createQuotaReader} from './quota.mjs';
import {createChannelQuotaReader} from './channels.mjs';
import {TeamConfigService} from '../configuration/service.mjs';
const here=path.dirname(fileURLToPath(import.meta.url));
export function createDashboardServer(source,{publicDir=path.join(here,'public'),secret=crypto.randomBytes(32).toString('hex'),quota=null,balances=null,configService=null}={}){
 const scoped=(snapshot,runId)=>runId?{...snapshot,runs:(snapshot.runs??[]).filter(r=>r.id===runId)}:snapshot;
 const clients=new Map(),assets={'/':'index.html','/app.js':'app.js','/quota.js':'quota.js','/usage.js':'usage.js','/config.js':'config.js','/topology.js':'topology.js','/style.css':'style.css','/favicon.svg':'favicon.svg'};
 const push=snapshot=>{for(const [res,runId] of clients){const msg='event: snapshot\ndata: '+JSON.stringify(scoped(snapshot,runId))+'\n\n';if(res.writableLength>2*1024*1024){res.end();clients.delete(res);}else res.write(msg);}};source.on('change',push);
 const server=http.createServer((req,res)=>{const host=req.headers.host??'';if(!/^(127\.0\.0\.1|localhost):\d+$/.test(host)){res.writeHead(403);res.end('Local host required');return;}const origin=req.headers.origin;if(origin&&origin!=='http://'+host){res.writeHead(403);res.end('Origin rejected');return;}
  const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"};for(const [k,v]of Object.entries(headers))res.setHeader(k,v);
  const url=new URL(req.url,'http://'+host),route=url.pathname;
  if(!['GET','HEAD'].includes(req.method)&&!(route==='/api/team-config'&&req.method==='POST')){res.writeHead(405,{Allow:'GET, HEAD'});res.end();return;}
  if(route==='/healthz'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({ok:true,stateReadOnly:true,configWritable:true}));return;}
  if(assets[route]){if(route==='/')res.setHeader('Set-Cookie',`team_dashboard=${secret}; Path=/; HttpOnly; SameSite=Strict`);const file=path.join(publicDir,assets[route]);const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml'};res.writeHead(200,{'Content-Type':types[path.extname(file)]});if(req.method==='HEAD')res.end();else fs.createReadStream(file).pipe(res);return;}
  const cookie=(req.headers.cookie??'').split(';').map(x=>x.trim()).find(x=>x.startsWith('team_dashboard='))?.slice(15);const cookieBytes=Buffer.from(cookie??''),secretBytes=Buffer.from(secret);if(cookieBytes.length!==secretBytes.length||!crypto.timingSafeEqual(cookieBytes,secretBytes)){res.writeHead(401);res.end('Open the dashboard page first');return;}
  if(route==='/api/team-config'){
   const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
   if(!configService){send(503,{error:'团队配置服务尚未就绪'});return;}
   if(req.method==='POST'){
    if(origin!=='http://'+host||req.headers['x-team-config']!=='1'||!String(req.headers['content-type']).startsWith('application/json')){send(403,{error:'请从团队配置页面保存'});return;}
    let body='',tooLarge=false;req.on('data',chunk=>{if(tooLarge)return;body+=chunk;if(Buffer.byteLength(body)>32768){tooLarge=true;send(413,{error:'配置请求过大'});}});
    req.on('end',()=>{if(tooLarge)return;let input;try{input=JSON.parse(body);}catch{send(400,{error:'配置格式无效'});return;}
     void configService.save(input).then(data=>send(200,data)).catch(error=>send(400,{error:/^(配置已|请|API|员工|该职能|共享|未知员工|Codex|另一个配置|正在保存|Paseo 尚未|当前 harness|未找到员工|缺少岗位|无效配置|无效备用|备用|本地备用|渠道|提醒|只能修改|设置|阈值|enabled)/.test(error.message)?error.message:'保存未完成，请重新读取配置后核对。当前员工未被重启。'}));
    });return;
   }
   void configService.read().then(data=>send(200,data)).catch(()=>send(503,{error:'团队配置暂时无法读取，请稍后重试'}));return;
  }
  if(route==='/api/state'){res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(scoped(source.snapshot(),url.searchParams.get('run'))));return;}
  if(route==='/api/balances'){
   if(!balances){res.writeHead(503,{'Content-Type':'application/json'});res.end(JSON.stringify({channels:[],status:'unavailable'}));return;}
   void balances.read({force:url.searchParams.get('refresh')==='1'}).then(data=>{if(res.destroyed)return;res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(data));}).catch(()=>{if(res.destroyed)return;res.writeHead(503,{'Content-Type':'application/json'});res.end(JSON.stringify({channels:[],status:'error'}));});return;
  }
  if(route==='/api/quota'){
   if(!quota){res.writeHead(503,{'Content-Type':'application/json'});res.end(JSON.stringify({status:'error',stale:true,error:{message:'额度查询尚未配置'}}));return;}
   void quota.read({force:url.searchParams.get('refresh')==='1'}).then(data=>{if(res.destroyed)return;res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(data));}).catch(()=>{if(res.destroyed)return;res.writeHead(503,{'Content-Type':'application/json'});res.end(JSON.stringify({status:'error',stale:true,error:{message:'额度查询暂不可用'}}));});return;
  }
  if(route==='/api/events'){if(clients.size>=20){res.writeHead(429);res.end();return;}res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Connection':'keep-alive','X-Accel-Buffering':'no'});res.write('retry: 2000\nevent: snapshot\ndata: '+JSON.stringify(scoped(source.snapshot(),url.searchParams.get('run')))+'\n\n');clients.set(res,url.searchParams.get('run'));req.on('close',()=>clients.delete(res));return;}
  res.writeHead(404);res.end('Not found');
 });const timer=setInterval(()=>{for(const res of clients.keys())res.write(': heartbeat '+Date.now()+'\n\n');},15000);timer.unref();server.on('close',()=>{clearInterval(timer);source.off('change',push);for(const r of clients.keys())r.end();});return {server,close:()=>{for(const r of clients.keys())r.end();return new Promise(resolve=>server.close(resolve));}};
}
if(process.argv.includes('--run')){const root='__PASEO_HOME__/teams/team',dir=path.join(root,'dashboard');fs.mkdirSync(dir,{recursive:true,mode:0o700});const key=path.join(dir,'session.key');if(!fs.existsSync(key))fs.writeFileSync(key,crypto.randomBytes(32).toString('hex'),{mode:0o600});const settings=fs.existsSync(path.join(dir,'settings.json'))?JSON.parse(fs.readFileSync(path.join(dir,'settings.json'))):{port:43127};const source=new TeamSource(root),quota=createQuotaReader({configPath:path.join(root,'..','..','shared-api.json')}),balances=createChannelQuotaReader({root,client:()=>source.c,sharedReader:quota,getRoster:()=>source.snapshot().runs[0]?.nodes??[],getProfiles:()=>Object.values(source.profiles)}),app=createDashboardServer(source,{secret:fs.readFileSync(key,'utf8').trim(),quota,balances,configService:new TeamConfigService({root,getApi:()=>source.api})});app.server.on('error',e=>{console.error('dashboard_server_error',e.code);process.exitCode=1;void source.close();});app.server.listen(settings.port,'127.0.0.1',()=>{const url=`http://127.0.0.1:${app.server.address().port}`;fs.writeFileSync(path.join(dir,'runtime.json'),JSON.stringify({pid:process.pid,url,startedAt:new Date().toISOString(),stateReadOnly:true,configWritable:true}),{mode:0o600});console.log('team_dashboard_ready '+url);source.start();});let closing=false;const close=async()=>{if(closing)return;closing=true;await source.close();await app.close();process.exit(0);};process.on('SIGTERM',close);process.on('SIGINT',close);}
