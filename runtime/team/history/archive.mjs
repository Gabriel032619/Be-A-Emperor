import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {DatabaseSync,backup} from 'node:sqlite';
export const now=()=>new Date().toISOString();
export const canonical=x=>JSON.stringify(x,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
export const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
export function scrub(value){
 if(typeof value==='string')return value.replace(/\b(?:sk|sk-or-v1)-[A-Za-z0-9_-]{10,}/g,'[REDACTED_KEY]').replace(/((?:api[_-]?key|authorization|access[_-]?token|password|secret)\s*[=:]\s*["']?)[^\s"',;}]+/gi,'$1[REDACTED]').replace(/Bearer\s+[^\s"']+/gi,'Bearer [REDACTED]');
 if(Array.isArray(value))return value.map(scrub);
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,/^(api.?key|authorization|access.?token|password|secret|env|environment)$/i.test(k)?'[REDACTED]':scrub(v)]));
 return value;
}
export function atomic(file,data){fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});const tmp=file+'.'+process.pid+'.tmp';const fd=fs.openSync(tmp,'w',0o600);try{fs.writeFileSync(fd,data);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(tmp,file);}
export class Archive {
 constructor(root,{readOnly=false}={}){this.root=root;this.readOnly=readOnly;if(!readOnly)fs.mkdirSync(root,{recursive:true,mode:0o700});this.file=path.join(root,'history.sqlite');this.db=new DatabaseSync(this.file,{readOnly});this.db.exec('PRAGMA busy_timeout=5000;');if(!readOnly){fs.chmodSync(this.file,0o600);this.db.exec(`PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;CREATE TABLE IF NOT EXISTS records(id INTEGER PRIMARY KEY,dedup TEXT UNIQUE NOT NULL,kind TEXT NOT NULL,agent TEXT,source_at TEXT,observed_at TEXT NOT NULL,data TEXT NOT NULL,digest TEXT NOT NULL,source_digest TEXT NOT NULL,redacted INTEGER NOT NULL,previous_hash TEXT NOT NULL,chain_hash TEXT NOT NULL);CREATE INDEX IF NOT EXISTS records_agent ON records(agent,kind,id);CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);CREATE TRIGGER IF NOT EXISTS immutable_update BEFORE UPDATE ON records BEGIN SELECT RAISE(ABORT,'history records are append-only');END;CREATE TRIGGER IF NOT EXISTS immutable_delete BEFORE DELETE ON records BEGIN SELECT RAISE(ABORT,'history records are append-only');END;`);}}
 append(kind,agent,data,{sourceAt=null,key=null}={}){
  if(this.readOnly)throw Error('read-only archive');const original=canonical(data),body=canonical(scrub(data)),digest=hash(body),dedup=key??[kind,agent??'',digest].join(':');
  this.db.exec('BEGIN IMMEDIATE');try{const old=this.db.prepare('SELECT id FROM records WHERE dedup=?').get(dedup);if(old){this.db.exec('COMMIT');return old.id;}
   const previous=this.db.prepare('SELECT chain_hash FROM records ORDER BY id DESC LIMIT 1').get()?.chain_hash??'0'.repeat(64);const observedAt=now();const chain=hash(canonical([previous,kind,agent??null,sourceAt,observedAt,digest,hash(original),dedup]));
   const r=this.db.prepare('INSERT INTO records(dedup,kind,agent,source_at,observed_at,data,digest,source_digest,redacted,previous_hash,chain_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(dedup,kind,agent??null,sourceAt,observedAt,body,digest,hash(original),Number(original!==body),previous,chain);this.db.exec('COMMIT');return Number(r.lastInsertRowid);
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 meta(key,value){if(arguments.length===1){const row=this.db.prepare('SELECT value FROM meta WHERE key=?').get(key);return row?JSON.parse(row.value):null;}if(this.readOnly)throw Error('read-only');this.db.prepare('INSERT INTO meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,canonical(value));}
 read(id){const r=this.db.prepare('SELECT * FROM records WHERE id=?').get(Number(id));if(!r)return null;return {...r,data:JSON.parse(r.data)};}
 latest(kind,agent){const r=agent===undefined?this.db.prepare('SELECT id FROM records WHERE kind=? ORDER BY id DESC LIMIT 1').get(kind):this.db.prepare('SELECT id FROM records WHERE kind=? AND agent=? ORDER BY id DESC LIMIT 1').get(kind,agent);return r?this.read(r.id):null;}
 count(){return this.db.prepare('SELECT count(*) AS n FROM records').get().n;}
 verify(){let previous='0'.repeat(64),count=0;for(const r of this.db.prepare('SELECT * FROM records ORDER BY id').iterate()){if(hash(r.data)!==r.digest||r.previous_hash!==previous||hash(canonical([previous,r.kind,r.agent,r.source_at,r.observed_at,r.digest,r.source_digest,r.dedup]))!==r.chain_hash)throw Error('archive integrity mismatch at '+r.id);previous=r.chain_hash;count++;}const integrity=this.db.prepare('PRAGMA integrity_check').get();if(Object.values(integrity)[0]!=='ok')throw Error('SQLite integrity failed');return {records:count,head:previous,sqlite:'ok'};}
 async backup(){const dir=path.join(this.root,'backups');fs.mkdirSync(dir,{recursive:true,mode:0o700});const p=path.join(dir,Date.now()+'.sqlite');await backup(this.db,p);fs.chmodSync(p,0o600);const test=new DatabaseSync(p,{readOnly:true});const check=Object.values(test.prepare('PRAGMA integrity_check').get())[0];test.close();if(check!=='ok')throw Error('backup integrity failed');const files=fs.readdirSync(dir).filter(n=>n.endsWith('.sqlite')).sort();for(const name of files.slice(0,-3))fs.unlinkSync(path.join(dir,name));this.meta('lastBackup',{at:now(),path:p,sha256:hash(fs.readFileSync(p)),integrity:'ok'});return p;}
 close(){this.db.close();}
}
export function agentView(a){return {id:a.id,title:a.title,provider:a.provider,model:a.model,cwd:a.cwd,workspaceId:a.workspaceId,status:a.status,createdAt:a.createdAt,updatedAt:a.updatedAt,archivedAt:a.archivedAt??null,labels:a.labels??{},pendingPermissions:(a.pendingPermissions??[]).map(p=>({id:p.id,kind:p.kind,name:p.name})),activeTurn:a.activeTurn??null};}
export function inScope(a,b,known){return a.workspaceId===b.workspaceId&&a.cwd===b.cwd&&a.labels?.['team.role']!=='historian'&&(a.id===b.leadId||a.labels?.['team.run']===b.runId||known.has(a.id)||known.has(a.labels?.['paseo.parent-agent-id']));}
export function makeHandoff(binding,board,agents,coverage,refs,heads){
 const tasks=board.tasks??{};const busy=agents.filter(a=>a.status==='running');const pending=agents.filter(a=>a.pendingPermissions?.length);
 const unfinished=Object.entries(tasks).filter(([,v])=>v.status!=='verified_done').map(([id,v])=>({id,...v}));
 return {schemaVersion:1,runId:binding.runId,project:binding.cwd,sourceRefs:refs,sourceHeads:heads,
  goalRef:'goal.txt（见档案 file_version 记录）',boardStatus:board.status,
  completedTaskIds:Object.entries(tasks).filter(([,v])=>v.status==='verified_done').map(([id])=>id),
  unfinished,decisions:board.decisions??[],agents,coverage,
  activeOperations:busy.map(a=>({agentId:a.id,role:a.labels?.['team.role']??'lead',status:a.status,instruction:'原会话仍在运行；只能读取交接，禁止重复启动其任务或接管写入。'})),
  knownUnknowns:[...unfinished.filter(t=>['unknown','needs_decision','blocked'].includes(t.status)).map(t=>({taskId:t.id,status:t.status})),
   ...(board.status==='verified_done'&&(busy.length||unfinished.length)?[{type:'stage_status_mismatch',detail:'run 的 verified_done 不能代表当前整项目已经完成。'}]:[]),
   {type:'coverage_boundary',detail:'档案覆盖已获取的 Paseo 导出历史及本地团队记录；不保证原厂未暴露、已删除或曾截断的信息完整。业务文件仅保留来源引用，未作为完整项目备份。'}],
  restoreProtocol:['先校验交接包 SHA-256 与 sourceRefs，再读取原始目标、最新用户变更和相关决策。','按历史记录 ID 查证，不把摘要当作唯一事实；任务板验收属于负责人登记，不是史官独立验收。','核对实时员工状态、未决权限、运行中的外部调用；状态 unknown 的操作不得重放。','接手者回报交接包版本、职责、已完成/未完成工单及下一步；丞相/用户确认写入归属后再执行。','旧会话未明确交出写入职责时，禁止新旧会话并行写同一范围。'],
  executionGate:{safeToAutoExecute:false,requiresFreshVerification:true,requiresOwnershipConfirmation:true,runningAgentIds:busy.map(a=>a.id),pendingPermissionAgentIds:pending.map(a=>a.id)},
  nextStep:'先只读恢复与核验；不得因上下文压缩自动创建员工、停止旧会话或重跑已完成实验。'};
}
export function writeHandoff(store,binding){
 const boardRecord=store.latest('board');if(!boardRecord)return null;const agents=store.meta('agents')??[];const coverage=store.meta('coverage')??{};
 const refs={board:boardRecord.id,goal:store.latest('goal')?.id??null,roles:store.meta('roleRefs')??{},recentUserRequests:store.meta('recentUsers')??{},recentReports:store.meta('recentReports')??{}};
 const pkg=makeHandoff(binding,boardRecord.data,agents,coverage,refs,store.meta('heads')??{});const content=canonical(pkg);const digest=hash(content);
 const old=store.meta('handoff');if(old?.sha256===digest)return old;
 const file=path.join(store.root,'handoffs',digest+'.json');if(!fs.existsSync(file))atomic(file,content+'\n');const recordId=store.append('handoff',null,pkg,{key:'handoff:'+digest});const m={schemaVersion:1,sha256:digest,recordId,createdAt:now(),path:file,runId:binding.runId};store.meta('handoff',m);atomic(path.join(store.root,'HANDOFF-LATEST.json'),JSON.stringify(m,null,2)+'\n');return m;
}
export function verifyHandoff(store,expected){const m=store.meta('handoff');if(!m)throw Error('handoff unavailable');const wanted=expected??m.sha256;if(!/^[a-f0-9]{64}$/.test(wanted))throw Error('invalid handoff hash');const file=path.join(store.root,'handoffs',wanted+'.json');const body=fs.readFileSync(file,'utf8').trimEnd();if(hash(body)!==wanted)throw Error('handoff checksum mismatch');const p=JSON.parse(body);for(const id of [p.sourceRefs.board,p.sourceRefs.goal,...Object.values(p.sourceRefs.roles??{}),...Object.values(p.sourceRefs.recentUserRequests??{}),...Object.values(p.sourceRefs.recentReports??{})].filter(Boolean)){const r=store.read(id);if(!r||hash(canonical(r.data))!==r.digest)throw Error('source record missing or corrupt: '+id);}
 return {verified:true,sha256:wanted,isLatest:wanted===m.sha256,package:p,executionAuthorized:false,reason:'只读交接校验；不会授权接管、派工或重复执行。'};}
