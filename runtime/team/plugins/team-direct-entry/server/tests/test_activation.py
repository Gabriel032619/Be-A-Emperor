import importlib.util, unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location('activate',Path(__file__).parents[1]/'activate.py')
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)

class ActivationTest(unittest.TestCase):
    def test_only_lead_entry_changes_and_live_options_survive(self):
        config={'agents':{'providers':{'claude':{'env':{'SENTINEL':'must-not-copy'}}}},
          'daemon':{'agentProfiles':[{'id':'lead','provider':'claude','model':'user-model','modeId':'auto',
            'thinkingOptionId':'high','featureValues':{'enabled':False},'notes':'original'},
            {'id':'writer','provider':'deepseek','model':'user-writer'}]}}
        bindings={'roles':{'lead':{'profileId':'lead','provider':'claude'},'writer':{'profileId':'writer'}}}
        c,b=mod.candidate(config,bindings)
        self.assertEqual(config['daemon']['agentProfiles'][0]['provider'],'claude')
        self.assertEqual(c['daemon']['agentProfiles'][0]['model'],'user-model')
        self.assertEqual(c['daemon']['agentProfiles'][0]['modeId'],'auto')
        self.assertEqual(c['daemon']['agentProfiles'][1],config['daemon']['agentProfiles'][1])
        self.assertNotIn('env',c['agents']['providers'][mod.ALIAS])
        c2,b2=mod.candidate(c,b);self.assertEqual(c,c2);self.assertEqual(b,b2)
    def test_unowned_alias_or_changed_harness_is_rejected(self):
        b={'roles':{'lead':{'profileId':'lead'}}}
        c={'agents':{'providers':{}},'daemon':{'agentProfiles':[{'id':'lead','provider':'kimi'}]}}
        with self.assertRaises(ValueError):mod.candidate(c,b)
        c['daemon']['agentProfiles'][0]['provider']='claude';c['agents']['providers'][mod.ALIAS]={'extends':'other'}
        with self.assertRaises(ValueError):mod.candidate(c,b)
