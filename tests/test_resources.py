import importlib.util,json,os,tempfile,unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location('resource_store',Path(__file__).resolve().parents[1]/'runtime/team/resources/store.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Resources(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory();self.root=Path(self.temp.name)
  for run in ['a','b']:
   p=self.root/'runs'/run;p.mkdir(parents=True);(p/'state.json').write_text(json.dumps({'run_id':run,'agents':{'lead':{'agentId':'lead-'+run},'resources':{'agentId':'steward-'+run}}}))
  self.item={'id':'test-api','kind':'api','label':'实验 API','purpose':'有界探针','private':{'url':'https://api.example.invalid','key':'fixture-private-value','model':'test-model'}}
 def tearDown(self):self.temp.cleanup()
 def call(self,action,args=None,run='a',actor=None):return m.operate(self.root,run,action,args or {},actor)
 def test_private_file_permissions_and_redacted_reads(self):
  self.call('put',self.item);file=self.root/'resources/private/resources.secrets.json'
  self.assertEqual(file.stat().st_mode&0o777,0o600);self.assertEqual(file.parent.stat().st_mode&0o777,0o700)
  for action,args in [('list',{}),('check',{'id':'test-api'}),('report',{'id':'test-api','status':'available','reason':'none'})]:
   text=json.dumps(self.call(action,args,actor='steward-a'));self.assertNotIn('fixture-private',text);self.assertNotIn('api.example',text);self.assertNotIn('test-model',text)
  self.assertEqual(self.call('environment',{'id':'test-api'},actor='lead-a')['EXPERIMENT_API_KEY'],'fixture-private-value')
 def test_cross_run_and_cross_agent_access_denied(self):
  self.call('put',self.item)
  self.assertEqual(self.call('list',run='b',actor='lead-b')['total'],0)
  for run,actor in [('b','lead-a'),('a','lead-b')]:
   with self.assertRaises(ValueError):self.call('environment',{'id':'test-api'},run,actor)
  with self.assertRaises(ValueError):self.call('check',{'id':'test-api'},'b','lead-b')
 def test_model_cannot_write_credentials_or_non_steward_report(self):
  with self.assertRaises(ValueError):self.call('put',self.item,actor='steward-a')
  self.call('put',self.item)
  with self.assertRaises(ValueError):self.call('report',{'id':'test-api','status':'available','reason':'none'},actor='lead-a')
 def test_missing_or_disabled_resource_cannot_execute(self):
  item={**self.item,'private':{'url':'https://api.example.invalid'}};result=self.call('put',item)
  self.assertFalse(result['configured']);self.assertEqual(result['missingFields'],['key']);self.assertEqual(result['connectivity'],'not_probed_by_registry')
  with self.assertRaises(ValueError):self.call('environment',{'id':'test-api'})
  self.call('put',{**self.item,'enabled':False})
  with self.assertRaises(ValueError):self.call('environment',{'id':'test-api'})
 def test_world_readable_and_symlink_vault_rejected(self):
  self.call('put',self.item);p=self.root/'resources/private/resources.secrets.json';p.chmod(0o644)
  with self.assertRaises(ValueError):self.call('list')
  p.chmod(0o600);q=p.with_name('other');p.rename(q);p.symlink_to(q)
  with self.assertRaises(ValueError):self.call('list')
 def test_metadata_and_url_cannot_carry_obvious_secrets(self):
  for item in [{**self.item,'label':'https://private.example.invalid'}, {**self.item,'private':{'url':'https://a.invalid?key=secret','key':'fixture'}},{**self.item,'private':{'password':'no'}}]:
   with self.assertRaises(ValueError):self.call('put',item)
 def test_ssh_uses_existing_identity_path_not_private_key_body(self):
  item={'id':'compute','kind':'ssh','private':{'host':'example.invalid','user':'worker','port':'22','identityFile':'/private/fixture/id_ed25519'}}
  self.call('put',item);env=self.call('environment',{'id':'compute'});self.assertEqual(env['EXPERIMENT_SSH_PORT'],'22')
  with self.assertRaises(ValueError):self.call('put',{**item,'private':{'identityFile':'relative-key'}})
