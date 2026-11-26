import {LIMITS,libraryStatus} from './library.mjs';
export function briefCheckpoint(p,store){const coverage=Object.entries(p.coverage??{}),incomplete=coverage.filter(([,v])=>v.status!=='available_history_backfilled').map(([id,v])=>({agentId:id,status:v.status}));
 return {runId:p.runId,boardStatus:p.boardStatus,completedCount:p.completedTaskIds.length,
 unfinished:p.unfinished.map(t=>({id:t.id,status:t.status,owner:t.owner??null})),
 agents:p.agents.map(a=>({id:a.id,role:a.labels?.['team.role']??'lead',status:a.status,pendingPermissionCount:a.pendingPermissions?.length??0})),
 activeOperations:p.activeOperations.map(a=>({agentId:a.agentId,role:a.role,status:a.status})),knownUnknowns:p.knownUnknowns,
 sourceRefs:p.sourceRefs,requiredEvidence:{goal:p.sourceRefs.goal,board:p.sourceRefs.board,userRequests:p.sourceRefs.recentUserRequests,boardFields:['/status','/tasks/<相关工单ID>','/decisions'],rule:'交接必须核对原始目标、用户最新约束、预算、未完成/unknown/在途操作和写入归属；这些证据不受搜索排名筛选。缺项返回 needs_evidence。'},
 coverage:{agents:coverage.length,incomplete,nativeHistoryCompleteness:'not_asserted',businessFiles:'references_only'},executionGate:p.executionGate,
 library:libraryStatus(store),retrievalLimits:LIMITS,detail:'完整交接包仍按 manifest.recordId 保存；仅在确有需要时分页读取相关字段。'};
}
