import fs from 'node:fs';
import {ROOT,ROLES,runInfo,profiles,rosterFile,read,write,uuid,materialize} from './core.mjs';
export async function ensureRoster(api,runId,root=ROOT){const state=runInfo(runId,root),file=rosterFile(runId,root);let roster=fs.existsSync(file)?read(file):{runId,leadId:state.agents.lead.agentId,workspaceId:state.workspace,agents:{}};if(roster.runId!==runId||roster.leadId!==state.agents.lead.agentId||roster.workspaceId!==state.workspace)throw Error('Review roster scope mismatch');const pp=profiles(root);
 for(const role of ROLES){let entry=roster.agents[role];if(!entry){const profile=pp[role];entry={agentId:uuid('team-review:'+runId+':'+role),profile,creation:'prepared'};roster.agents[role]=entry;write(file,roster);}
  const ref=api.agents.ref(entry.agentId);await ref.refresh();let a=ref.current();if(!a){const systemPrompt=fs.readFileSync(`${root}/roles/${role}.txt`,'utf8')+`\n当前 run=${runId}；项目=${state.project}；丞相=${roster.leadId}。\n`;
   entry.creation='creating';write(file,roster);const child=await api.workspaces.ref(state.workspace).agents.create({agentId:entry.agentId,idempotencyKey:'team-review:'+runId+':'+role,parent:roster.leadId,title:entry.profile.name,config:materialize(entry.profile,systemPrompt),labels:{'team.run':runId,'team.role':role,'team.review':'true'}});a=child.current();}
  if(!a||a.id!==entry.agentId||a.workspaceId!==state.workspace||a.cwd!==state.project||a.labels?.['paseo.parent-agent-id']!==roster.leadId||a.labels?.['team.run']!==runId||a.labels?.['team.role']!==role||a.archivedAt)throw Error('Review agent identity mismatch: '+role);
  entry.creation='ready';entry.actual={provider:a.provider,model:a.model,createdAt:a.createdAt};write(file,roster);
 }
 return roster;
}
