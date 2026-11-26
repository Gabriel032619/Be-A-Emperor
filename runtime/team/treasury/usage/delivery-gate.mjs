const completed=new Set(['completed','verified','resolved','cancelled','compacted_verified_used','effective_compaction_accepted_no_successor_needed']);
export function deliveryBlock(items,agent,compactTokens,control){
 if(['paused','completed','waiting_user'].includes(control?.status))return 'run_'+control.status+'_report_saved_for_next_normal_event';
 const active=items.some(x=>x.agentId===agent.id&&x.status&&!completed.has(x.status));
 const used=agent.lastUsage?.contextWindowUsedTokens;
 if(active&&!(used>0&&used<=compactTokens))return 'coordinator_context_maintenance_pending';
 return null;
}
