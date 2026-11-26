import importlib.util,json,os,tempfile,unittest
from pathlib import Path
from types import SimpleNamespace
spec=importlib.util.spec_from_file_location('installer',Path(__file__).parents[1]/'scripts/install.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class InstallTests(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.base=Path(self.temp.name);self.home=self.base/'home';self.models=self.base/'models.json';self.models.write_text(json.dumps({h:'fixture-'+h for h in ['claude','codex','kimi','zcode','deepseek','antigravity']}))
  self.args=m.parser().parse_args(['--models',str(self.models),'--home',str(self.home),'--cli-root',str(self.base/'cli'),'--node-bin','/usr/bin/node','--paseo-bin','/usr/bin/paseo','--kimi-config',str(self.base/'kimi/config.toml'),'--antigravity-bin','/usr/bin/antigravity'])
 def test_default_is_read_only(self):m.install(self.args);self.assertFalse(self.home.exists())
 def test_render_is_scoped_and_has_no_real_credentials(self):
  self.args.render_only=True;m.install(self.args);r=self.home/'teams/team'
  self.assertEqual(json.loads((r/'history/bindings.json').read_text()),{'bindings':[]});self.assertEqual(json.loads((r/'sentinel/bindings.json').read_text()),{'bindings':[]})
  self.assertFalse(any((r/'runs').iterdir()));self.assertEqual(len(json.loads((self.home/'config.json').read_text())['daemon']['agentProfiles']),15)
  for p in r.rglob('*'):
   if p.is_file():self.assertNotIn('__PASEO_HOME__',p.read_text())
  self.assertTrue((self.home/'bin/paseo-team').stat().st_mode&0o100)
  with self.assertRaisesRegex(ValueError,'already exists'):m.install(self.args)
 def test_model_placeholders_are_rejected(self):
  self.models.write_text(json.dumps({h:'YOUR_MODEL' for h in m.ROLES}));self.assertRaises(ValueError,m.install,self.args)
 def test_render_cannot_overwrite_an_existing_config(self):
  self.home.mkdir();p=self.home/'config.json';p.write_text('{"untouched":true}');self.args.render_only=True
  self.assertRaises(ValueError,m.install,self.args);self.assertEqual(p.read_text(),'{"untouched":true}')
 def test_model_ids_match_native_harnesses(self):
  self.assertEqual(m.native_model('zcode','glm-example'),'paseo-custom\\glm-example');self.assertEqual(json.loads(m.native_model('deepseek','example')),['paseo-deepseek','example']);self.assertEqual(m.native_model('kimi','example'),'proxy/example')
if __name__=='__main__':unittest.main()
