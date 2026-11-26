import importlib.util,json,tempfile,unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]/'runtime/team/resources'
spec=importlib.util.spec_from_file_location('resources_store_notes',ROOT/'store.py');store=importlib.util.module_from_spec(spec);spec.loader.exec_module(store)
from notes import parse_notes,ensure_notes
class Notes(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name)
  for r in ['a','b']:
   p=self.root/'runs'/r;p.mkdir(parents=True);(p/'state.json').write_text(json.dumps({'run_id':r,'agents':{'resources':{'agentId':'steward-'+r},'lead':{'agentId':'lead-'+r}}}))
 def tearDown(self):self.tmp.cleanup()
 def call(self,action,args=None,run='a',actor='steward-a'):return store.operate(self.root,run,action,args or {},actor)
 def test_natural_language_redacts_credentials_and_connection_values(self):
  text='用于 C4 的 API\n地址是 https://fixture.invalid/v1\nAPI key: sk-1234567890123456\n模型：flash-test\nSSH: ssh -p 2222 -i /private/fixture/key researcher@host.example\n仓库: git@github.com:example/research.git\n'
  public,values=parse_notes(text);result=json.dumps(public,ensure_ascii=False)
  for value in ['sk-1234567890123456','fixture.invalid','researcher','host.example','/private/fixture/key','example/research.git']:self.assertNotIn(value,result)
  self.assertIn('用于 C4',public['text']);self.assertIn('secret',[x['kind'] for x in public['fields']]);self.assertIn('user',[x['kind'] for x in public['fields']]);self.assertIn('sk-1234567890123456',values.values())
 def test_steward_registers_only_references_from_current_project_document(self):
  p=ensure_notes(self.root,'a');p.write_text('用途：小规模探针\nURL: https://fixture.invalid/v1\nkey: fixture-private-key\nmodel: flash\n')
  doc=self.call('read_notes');refs={x['kind']:x['id'] for x in doc['fields']}
  args={'id':'probe','kind':'api','label':'探针 API','purpose':'小规模探针','notesRevision':doc['revision'],'references':{'url':refs['url'],'key':refs['secret'],'model':refs['model']}}
  result=self.call('register_notes',args);self.assertTrue(result['configured']);self.assertNotIn('fixture-private-key',json.dumps(result))
  self.assertEqual(self.call('environment',{'id':'probe'})['EXPERIMENT_API_KEY'],'fixture-private-key')
  self.assertEqual(self.call('list',run='b',actor='steward-b')['total'],0)
  with self.assertRaises(ValueError):self.call('register_notes',args,run='b')
  with self.assertRaises(ValueError):self.call('read_notes',actor='lead-a')
 def test_stale_document_and_invented_references_are_rejected(self):
  p=ensure_notes(self.root,'a');p.write_text('url: https://example.invalid\nkey: fixture-token\n');doc=self.call('read_notes');args={'id':'api','kind':'api','notesRevision':doc['revision'],'references':{'url':'v1','key':'missing'}}
  with self.assertRaises(ValueError):self.call('register_notes',args)
  p.write_text(p.read_text()+'补充说明\n');args['references']['key']='v2'
  with self.assertRaises(ValueError):self.call('register_notes',args)
  self.assertEqual(self.call('list')['total'],0)
 def test_txt_is_private_and_creating_notes_never_changes_existing_text(self):
  p=ensure_notes(self.root,'a');self.assertEqual(p.stat().st_mode&0o777,0o600);p.write_text('用户自己的说明');self.assertEqual(ensure_notes(self.root,'a').read_text(),'用户自己的说明')
  p.chmod(0o644)
  with self.assertRaises(ValueError):ensure_notes(self.root,'a')
