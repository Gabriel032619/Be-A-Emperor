import contextlib,importlib.util,io,json,os,tempfile,unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('team_entry',ROOT/'runtime/team/team.py');team=importlib.util.module_from_spec(spec);spec.loader.exec_module(team)
class Registration(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name);self.run=self.root/'runs/run-a';self.run.mkdir(parents=True)
  self.state={'run_id':'run-a','workspace':'workspace-a','project':'/project-a','agents':{'lead':{'agentId':'lead-a'},'coordinator':{'agentId':'coord-a'}},'tasks':{},'events':[]}
  team.write(self.run/'state.json',self.state)
  self.identity={'Id':'worker-a','Cwd':'/project-a','WorkspaceId':'workspace-a','ParentAgentId':'coord-a','Labels':{'team.run':'run-a','team.role':'research','team.task':'task-a'},'Status':'idle','ArchivedAt':None}
  self.stack=contextlib.ExitStack();self.stack.enter_context(patch.object(team,'ROOT',self.root));self.stack.enter_context(patch.dict(os.environ,{},clear=True));self.stack.enter_context(patch.object(team,'binding',return_value={'id':'team-research'}));self.stack.enter_context(patch.object(team,'cli',side_effect=AssertionError('CLI inspect lacks identity fields')))
 def tearDown(self):self.stack.close();self.tmp.cleanup()
 def register(self,id='worker-a',identity=None):
  with patch.object(team,'inspect_identity',return_value=identity or self.identity),contextlib.redirect_stdout(io.StringIO()):team.register(SimpleNamespace(run='run-a',role='research',agent_id=id))
 def read(self):return team.read(self.run/'state.json')
 def test_register_uses_complete_identity_and_is_idempotent(self):
  self.register();self.register();s=self.read();self.assertEqual(s['agents']['research']['agentId'],'worker-a');self.assertEqual(len(s['members']),1)
 def test_bad_scope_parent_role_archived_rejected_without_writes(self):
  for key,value in [('WorkspaceId','wrong'),('Cwd','/other'),('ParentAgentId','other'),('Labels',{'team.run':'other','team.role':'research'}),('ArchivedAt','today')]:
   with self.subTest(key=key),self.assertRaises(ValueError):self.register(identity={**self.identity,key:value})
   self.assertNotIn('research',self.read()['agents'])
 def test_parallel_workers_are_task_addressable_without_silent_role_overwrite(self):
  self.register();second={**self.identity,'Id':'worker-b','Labels':{**self.identity['Labels'],'team.task':'task-b'}};self.register('worker-b',second);s=self.read();self.assertEqual(len(s['members']),2);self.assertEqual(s['agents']['research']['agentId'],'worker-a')
  with patch.object(team,'inspect_identity',return_value=second),contextlib.redirect_stdout(io.StringIO()) as output:team.resolve(SimpleNamespace(run='run-a',role='research',task_id='task-b'))
  self.assertEqual(json.loads(output.getvalue())['agentId'],'worker-b')
  with self.assertRaisesRegex(ValueError,'ambiguous'):team.resolve(SimpleNamespace(run='run-a',role='research',task_id=None))
 def test_same_task_requires_explicit_handoff(self):
  self.register()
  with self.assertRaisesRegex(ValueError,'takeover'):self.register('worker-b',{**self.identity,'Id':'worker-b'})
  self.assertEqual(len(self.read()['members']),1)
 def test_completed_task_can_yield_default_role_to_new_task(self):
  self.register();s=self.read();s['tasks']['task-a']={'status':'verified_done'};team.write(self.run/'state.json',s)
  self.register('worker-b',{**self.identity,'Id':'worker-b','Labels':{**self.identity['Labels'],'team.task':'task-b'}});self.assertEqual(self.read()['agents']['research']['agentId'],'worker-b');self.assertEqual(len(self.read()['members']),2)
 def test_foreign_caller_cannot_resolve_and_archived_target_is_rejected(self):
  self.register();args=SimpleNamespace(run='run-a',role='research',task_id='task-a')
  with patch.dict(os.environ,{'PASEO_AGENT_ID':'foreign'}),self.assertRaisesRegex(ValueError,'another team'):team.resolve(args)
  with patch.object(team,'inspect_identity',return_value={**self.identity,'ArchivedAt':'today'}),self.assertRaisesRegex(ValueError,'stale'):team.resolve(args)
if __name__=='__main__':unittest.main()
