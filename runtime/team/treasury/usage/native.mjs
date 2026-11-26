import fs from 'node:fs';import path from 'node:path';import readline from 'node:readline';import {DatabaseSync} from 'node:sqlite';
const n=x=>Number.isFinite(x)&&x>=0?x:0;
export const bucket=(input=0,cacheRead=0,cacheWrite=0,output=0)=>({input:n(input),cacheRead:n(cacheRead),cacheWrite:n(cacheWrite),output:n(output),total:n(input)+n(cacheRead)+n(cacheWrite)+n(output)});
const add=(a,b)=>{for(const k of Object.keys(a))a[k]+=b[k];};
export function normalize(kind,u){if(kind==='claude')return bucket(u.input_tokens,u.cache_read_input_tokens,u.cache_creation_input_tokens,u.output_tokens);if(kind==='kimi')return bucket(u.inputOther,u.inputCacheRead,u.inputCacheCreation,u.output);if(kind==='deepseek')return bucket(u.uncachedInputTokens,u.cacheReadTokens,u.cacheWriteTokens,u.outputTokens);return bucket(Math.max(0,n(u.input_tokens)-n(u.cached_input_tokens??u.cache_read_input_tokens)-n(u.cache_write_input_tokens??u.cache_creation_input_tokens)),u.cached_input_tokens??u.cache_read_input_tokens,u.cache_write_input_tokens??u.cache_creation_input_tokens,u.output_tokens);}
export async function parseLog(file,kind){const totals=bucket(),unique=new Map();let latest=null,count=0,at=null,context=null;const input=fs.createReadStream(file);const lines=readline.createInterface({input,crlfDelay:Infinity});try{for await(const line of lines){let r;try{r=JSON.parse(line);}catch{continue;}
 if(kind==='claude'&&r.type==='assistant'&&r.message?.usage){unique.set(r.message.id??r.uuid,{usage:normalize(kind,r.message.usage),at:r.timestamp});}
 if(kind==='kimi'&&r.type==='usage.record'){const usage=normalize(kind,r.usage??{});add(totals,usage);count++;at=r.time;if(context&&r.time>context.at)context={used:usage.total,inputTokens:usage.input+usage.cacheRead+usage.cacheWrite,at:r.time,basis:'native_request',note:'压缩后真实请求用量'};}
 if(kind==='kimi'&&r.type==='context.apply_compaction'&&Number.isFinite(r.tokensAfter)&&r.agentId==='main')context={used:r.tokensAfter,at:r.time,basis:'native_compaction',pendingInputVerification:true,note:'原生压缩后计数，首请求待核验'};
 if(kind==='codex'&&r.type==='event_msg'&&r.payload?.type==='token_count'&&r.payload.info?.total_token_usage){latest=normalize(kind,r.payload.info.total_token_usage);at=r.timestamp;count++;}
 }}finally{lines.close();input.destroy();}
 if(kind==='claude')for(const v of unique.values()){add(totals,v.usage);count++;at=v.at;}
 return {totals:latest??totals,context,requests:kind==='codex'?null:count,sourceAt:typeof at==='number'?new Date(at).toISOString():at,coverage:kind==='codex'?'原厂会话累计计数':'本机会话日志中已保存的用量记录',source:kind+' native'};}
function children(dir){try{return fs.readdirSync(dir,{withFileTypes:true}).filter(d=>d.isDirectory()).map(d=>path.join(dir,d.name));}catch{return [];}}
export class NativeUsage{
 constructor({home='__USER_HOME__',teamRoot='__PASEO_HOME__/teams/team'}={}){this.home=home;this.teamRoot=teamRoot;this.files=new Map();this.cache=new Map();}
 async read(a){const sid=a.runtimeInfo?.sessionId;if(!sid||!/^[a-zA-Z0-9_-]+$/.test(sid))return {available:false,reason:'原厂 session ID 尚不可用'};
 if(a.provider.includes('antigravity'))return {available:false,sessionId:sid,reason:'Antigravity 累计 token 暂未暴露；当前上下文采用 Paseo 原厂事件，不估算累计为零'};
 const p=a.provider,kind=p.includes('codex')?'codex':p.includes('kimi')?'kimi':p.includes('deepseek')?'deepseek':p==='zcode'?'zcode':'claude';
 try{if(kind==='zcode')return {...this.zcode(sid,a.cwd),available:true,sessionId:sid};
 let file=this.files.get(kind+':'+sid);
 if(!file){if(kind==='claude')file=children(path.join(this.home,'.claude/projects')).map(d=>path.join(d,sid+'.jsonl')).find(fs.existsSync);
 else if(kind==='kimi')file=children(path.join(this.home,'.kimi-code/sessions')).map(d=>path.join(d,sid,'agents/main/wire.jsonl')).find(fs.existsSync);
 else if(kind==='deepseek'){const role=a.labels?.['team.role'];const base=({treasury:'treasury',historian:'history',sentinel:'sentinel',resources:'resources'})[role];file=path.join(base?path.join(this.teamRoot,base,'deepseek-home'):path.join(this.home,'.paseo/integrations/deepseek-home'),'storages/session_projcache/sessions',sid+'.json');}
 else{const dates=children(path.join(this.home,'.codex/sessions')).flatMap(children).flatMap(children);for(const d of dates){const match=fs.readdirSync(d).find(f=>f.endsWith(sid+'.jsonl'));if(match){file=path.join(d,match);break;}}}
 if(file)this.files.set(kind+':'+sid,file);}
 if(!file||!fs.existsSync(file))return {available:false,sessionId:sid,reason:'原厂用量日志未找到；仅展示 Paseo 上下文指标'};
 const st=fs.statSync(file),key=st.size+':'+st.mtimeMs;let cached=this.cache.get(file);if(cached?.key!==key){let data;if(kind==='deepseek'){const d=JSON.parse(fs.readFileSync(file,'utf8')),u=d.record?.rows?.tokenUsage?.val?.totals;if(!u)throw Error('usage missing');data={totals:normalize(kind,u),requests:null,sourceAt:new Date(st.mtimeMs).toISOString(),source:'DeepSeek native projection',coverage:'原厂会话累计计数'};}else data=await parseLog(file,kind);cached={key,data};this.cache.set(file,cached);}return {...cached.data,available:true,sessionId:sid};
 }catch{return {available:false,sessionId:sid,reason:'原厂用量记录暂不可读；不估算为零'};}}
 zcode(sid,cwd){const b=JSON.parse(fs.readFileSync(path.join(this.home,'.paseo/integrations/zcode-home/.zcode/v2/acp-lazy-sessions.json'),'utf8'))[sid];if(!b?.zcodeSid||b.cwd!==cwd)throw Error('session binding missing');const db=new DatabaseSync(path.join(this.home,'.zcode/cli/db/db.sqlite'),{readOnly:true});try{db.exec('PRAGMA busy_timeout=1000');const session=db.prepare('SELECT directory FROM session WHERE id=?').get(b.zcodeSid);if(session?.directory!==cwd)throw Error('scope mismatch');const u=db.prepare('SELECT count(*) AS requests,sum(input_tokens) AS input_tokens,sum(cache_read_input_tokens) AS cache_read_input_tokens,sum(cache_creation_input_tokens) AS cache_creation_input_tokens,sum(output_tokens) AS output_tokens,max(completed_at) AS at FROM model_usage WHERE session_id=?').get(b.zcodeSid);return {totals:normalize('zcode',u),requests:u.requests,sourceAt:u.at?new Date(u.at).toISOString():null,source:'ZCode model_usage',coverage:'原厂会话模型调用记录；包括已记录消耗的失败/取消调用'};}finally{db.close();}}
}
