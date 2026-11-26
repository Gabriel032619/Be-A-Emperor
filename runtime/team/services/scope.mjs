import fs from 'node:fs';
import path from 'node:path';

export const serviceKinds={historian:'history',sentinel:'sentinel',treasury:'treasury',resources:'resources'};
export function validRun(runId){if(!/^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(runId??''))throw Error('invalid team run');return runId;}
export function readBoard(root,runId){const s=JSON.parse(fs.readFileSync(path.join(root,'runs',validRun(runId),'state.json'),'utf8'));if(s.run_id!==runId||!s.workspace||!s.project||!s.agents?.lead?.agentId)throw Error('unbound team run');return s;}
export function assertBinding(b,s){
 if(!b||b.runId!==s.run_id||b.workspaceId!==s.workspace||b.cwd!==s.project||b.leadId!==s.agents.lead.agentId||!b.agentId)throw Error('service binding scope mismatch');
 return b;
}
export function assertAgent(a,b,role){
 if(!a||a.id!==b.agentId||a.archivedAt||a.cwd!==b.cwd||a.workspaceId!==b.workspaceId||a.labels?.['team.run']!==b.runId||a.labels?.['team.role']!==role||a.labels?.['paseo.parent-agent-id']!==b.leadId)throw Error('service agent identity mismatch: '+role);
 return a;
}
export function selectBinding(root,role,{agentId,runId,cwd}={}){
 const kind=serviceKinds[role];if(!kind)throw Error('unknown service role');
 if(!agentId&&!runId)throw Error('explicit run or service agent identity required; cwd/name fallback is disabled');
 const all=JSON.parse(fs.readFileSync(path.join(root,kind,'bindings.json'),'utf8')).bindings;
 const matches=all.filter(b=>(!agentId||b.agentId===agentId)&&(!runId||b.runId===runId)&&(!cwd||b.cwd===cwd));
 if(matches.length!==1)throw Error('missing, ambiguous or cross-project service binding');
 const b=assertBinding(matches[0],readBoard(root,matches[0].runId));
 const recorded=readBoard(root,b.runId).agents[role]?.agentId;
 if(recorded&&recorded!==b.agentId)throw Error('service roster differs from binding');
 return b;
}
export function assertPromptScope(binding,parts){
 // Only explicit target markers are routing metadata. Ordinary evidence may mention other projects.
 const text=(parts??[]).filter(p=>p.type==='text').map(p=>p.text).join('\n');
 const runs=[...text.matchAll(/\brun(?:Id|_id)?\s*[=:]\s*["']?([A-Za-z0-9][A-Za-z0-9._-]{0,100})/g)].map(m=>m[1]);
 if(runs.some(r=>r!==binding.runId))throw Error('target run differs from this service; cross-project request rejected before model call');
}
export function assertCaller(board,actor,root){
 if(!actor)return;
 const ids=new Set([...Object.values(board.agents??{}),...Object.values(board.members??{})].map(a=>a.agentId));
 if(root){
  const file=path.join(root,'review/rosters',validRun(board.run_id)+'.json');
  if(fs.existsSync(file)){
   const roster=JSON.parse(fs.readFileSync(file,'utf8'));
   if(roster.runId!==board.run_id||roster.workspaceId!==board.workspace||roster.leadId!==board.agents.lead.agentId)throw Error('review roster scope mismatch');
   for(const a of Object.values(roster.agents??{}))ids.add(a.agentId);
  }
  for(const kind of Object.values(serviceKinds)){
   const f=path.join(root,kind,'bindings.json');if(!fs.existsSync(f))continue;
   for(const b of JSON.parse(fs.readFileSync(f,'utf8')).bindings??[])if(b.runId===board.run_id)ids.add(assertBinding(b,board).agentId);
  }
 }
 if(!ids.has(actor))throw Error('caller belongs to another team');
}
