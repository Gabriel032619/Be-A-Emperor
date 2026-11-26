import importlib.util, json, tempfile, unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

spec = importlib.util.spec_from_file_location('store', Path(__file__).parents[1] / 'store.py')
store = importlib.util.module_from_spec(spec); spec.loader.exec_module(store)

class StoreTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.base = Path(self.tmp.name)
        self.root = self.base/'home/teams/team'; (self.root/'roles').mkdir(parents=True)
        (self.root/'roles/coordinator.txt').write_text('协调员规则')
        (self.root/'team.txt').write_text('共同规则，worker 不再派生。')
        self.project = self.base/'project'; self.project.mkdir()
        self.aid = '11111111-1111-4111-8111-111111111111'
        self.cid = '22222222-2222-4222-8222-222222222222'
        self.x = {'agentId': self.aid, 'project': str(self.project), 'workspaceId': 'wks1',
            'goal': '只在项目内完成任务', 'profiles': {'lead': {'id':'team-lead','provider':'team-lead-auto'}},
            'coordinatorId': self.cid, 'create': {'agentId':self.cid, 'config':{'provider':'zcode/model'}}}
    def tearDown(self): self.tmp.cleanup()
    def call(self, action, **kw): return store.operate(self.root, action, {**self.x, **kw})
    def test_init_is_idempotent_and_compatible(self):
        a = self.call('init'); path = Path(a['stateFile']); state = json.loads(path.read_text())
        self.assertEqual(state['agents']['lead']['agentId'], self.aid)
        state['tasks']['done'] = {'status':'verified_done'}; store.atomic(path, state)
        self.call('init', goal='新的内容不应覆盖旧工单')
        self.assertEqual(json.loads(path.read_text())['tasks']['done']['status'], 'verified_done')
        self.assertEqual((path.parent/'goal.txt').read_text(), self.x['goal'])
        self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        self.assertTrue((path.parent/'prompts/bootstrap-coordinator.txt').exists())
    def test_wrong_parent_cannot_bind_or_change_state(self):
        a = self.call('init'); p = Path(a['stateFile']); before = p.read_bytes()
        child = {'id':self.cid,'cwd':str(self.project),'workspaceId':'wks1','provider':'zcode',
                 'labels':{'paseo.parent-agent-id':'wrong'}}
        with self.assertRaises(ValueError): self.call('bind', child=child)
        self.assertEqual(p.read_bytes(), before)
    def test_native_parent_binding_and_delivery_marker_survive_reload(self):
        a = self.call('init'); child = {'id':self.cid,'cwd':str(self.project),'workspaceId':'wks1',
            'provider':'zcode','labels':{'paseo.parent-agent-id':self.aid}}
        self.call('bind', child=child); self.call('phase', phase='dispatched')
        b = self.call('get'); self.assertEqual(b['phase'], 'dispatched')
        self.assertEqual(json.loads(Path(a['stateFile']).read_text())['agents']['coordinator']['parentAgentId'],self.aid)
    def test_parallel_init_and_workspace_mismatch(self):
        with ThreadPoolExecutor(max_workers=4) as pool:
            out = list(pool.map(lambda _: self.call('init'), range(8)))
        self.assertEqual(len({v['stateFile'] for v in out}),1)
        with self.assertRaises(ValueError): self.call('get', workspaceId='wrong')
    def test_artifacts_cannot_escape_via_symlink(self):
        target = self.base/'elsewhere'; target.mkdir()
        (self.project/'.paseo-team').symlink_to(target, target_is_directory=True)
        with self.assertRaises(ValueError): self.call('init')
        self.assertEqual(list(target.iterdir()), [])
    def test_coordinator_notice_is_claimed_once_and_only_for_active_owner(self):
        self.call('init')
        child = {'id':self.cid,'cwd':str(self.project),'workspaceId':'wks1',
            'provider':'zcode','labels':{'paseo.parent-agent-id':self.aid}}
        self.call('bind', child=child)
        self.assertFalse(self.call('notice', coordinatorId='wrong', noticeKey='end1')['deliverNotice'])
        self.assertTrue(self.call('notice', coordinatorId=self.cid, noticeKey='end1')['deliverNotice'])
        self.assertFalse(self.call('notice', coordinatorId=self.cid, noticeKey='end1')['deliverNotice'])

if __name__ == '__main__': unittest.main()
