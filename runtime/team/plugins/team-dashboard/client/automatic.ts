import type {Binding} from '../shared/progress.ts';
// Pure state machine: a closed panel stays closed after successful setup.
export function nextAutomaticStep(b:Binding,workspaceId:string,has:(step:string)=>boolean){
 if(!b.autoOpen||has('complete'))return null;
 if(workspaceId===b.sourceWorkspaceId)return 'board' as const;
 if(workspaceId===b.dashboardWorkspaceId)return 'browser' as const;
 return null;
}
