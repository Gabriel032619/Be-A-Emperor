import {connectToDaemon} from '__CLI_ROOT__/dist/utils/client.js';
import {createPaseoApi} from '__CLI_ROOT__/node_modules/@getpaseo/client/dist/index.js';
const [id]=process.argv.slice(2);
if(!/^[a-f0-9]{8}-[a-f0-9-]{27}$/.test(id??''))throw Error('An exact agent UUID is required');
const c=await connectToDaemon({target:{kind:'instance',home:'__PASEO_HOME__'}}),api=createPaseoApi(c);
try{
 const ref=api.agents.ref(id);await ref.refresh();const a=ref.current();
 if(!a||a.id!==id)throw Error('Agent not found');
 console.log(JSON.stringify({Id:a.id,Name:a.title,Provider:a.provider,Model:a.model,Status:a.status,
  Archived:!!a.archivedAt,ArchivedAt:a.archivedAt??null,Cwd:a.cwd,WorkspaceId:a.workspaceId,
  ParentAgentId:a.labels?.['paseo.parent-agent-id']??null,Labels:a.labels??{},NativeSessionId:a.nativeSessionId,
  PendingPermissions:(a.pendingPermissions??[]).map(p=>({id:p.id}))}));
}finally{await api.dispose();await c.close();}
