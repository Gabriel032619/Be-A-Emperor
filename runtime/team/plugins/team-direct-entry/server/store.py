#!/usr/bin/env python3
"""Bootstrap-only state mutations, using the existing team's fcntl lock."""
import datetime, fcntl, hashlib, json, os, re, sys
from pathlib import Path

def now(): return datetime.datetime.now(datetime.timezone.utc).isoformat()
def atomic(p, value):
    p = Path(p); p.parent.mkdir(parents=True, exist_ok=True)
    t = p.with_name(p.name + '.tmp-' + str(os.getpid()))
    t.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n'); t.chmod(0o600); t.replace(p)
def textfile(p, text):
    p = Path(p); p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text); p.chmod(0o600)
def operate(root, action, x):
    root = Path(root); aid = x['agentId']
    if not re.fullmatch(r'[a-f0-9-]{36}', aid): raise ValueError('Invalid agent ID')
    rid = 'chat-' + aid; r = root / 'runs' / rid; f = r / 'state.json'
    if action == 'get' and not f.exists(): return {'exists': False}
    r.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (r / '.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        state = json.loads(f.read_text()) if f.exists() else None
        if state:
            if (state['project'] != x['project'] or state['workspace'] != x['workspaceId'] or
                state.get('agents', {}).get('lead', {}).get('agentId') != aid or not state.get('autoEntry')):
                raise ValueError('Existing run identity mismatch')
        elif action != 'init': raise ValueError('Run is not initialized')
        if action == 'init' and state is None:
            project = Path(x['project'])
            if not project.is_dir(): raise ValueError('Workspace directory missing')
            artifacts = project / '.paseo-team' / rid / 'artifacts'
            if not artifacts.resolve().is_relative_to(project.resolve()):
                raise ValueError('Artifact path escapes the workspace')
            artifacts.mkdir(parents=True, exist_ok=True, mode=0o700)
            marker = '[team-direct-bootstrap:' + aid + ']'
            card = {'task_id': 'bootstrap', 'goal': x['goal'],
              'known_facts': ['用户为本条需求明确选择团队；插件已经创建并登记你，保留真实父子关系。'],
              'inputs': [str(r/'goal.txt'), str(root/'team.txt')],
              'scope': ['按需派工，最多两个worker并发；只读调研或范围明确的任务可以先推进。',
                '方案、架构、研究假设及核心评估语义由丞相决定；不擅自替换模型或权限。',
                '用户的问题若只需解释，直接向丞相汇报即可，不为了凑岗位启动worker。',
                '已有权限拒绝不是换agent重试同一受限动作的授权；不可替用户审批权限。'],
              'acceptance': ['真实执行与证据对应；由丞相最终验收。'],
              'attempted': ['自动绑定丞相与协调员，尚未运行任何业务工单。'],
              'deliverables': ['简短执行合同与工单、真实证据和阶段汇总。'],
              'escalation': ['关键决定、权限问题、预算或两轮无进展时联系原生父会话。']}
            if x.get('adopted'):
                card['known_facts'].append('接入已有会话：先盘点现有产物和权限状态，不重跑已完成步骤。')
                card['scope'].append('当前接入会话曾有凭据搬运和API探测被自动权限审查拒绝。此类动作保持blocked，须由用户在原权限机制明确批准；不能换agent执行。可先开展不依赖它们的只读调研。')
            role = (root/'roles/coordinator.txt').read_text()
            protocol = (root/'team.txt').read_text()
            prompt_file = r/'prompts/bootstrap-coordinator.txt'
            execution = ('本任务卡是已生效的执行合同，不是让你讨论团队架构。范围明确且无权限阻塞时直接派工，不等丞相另发“收到/同意”。'
              '读取 state 与本合同后，只做必要的 list_profiles → 写 worker 任务卡 → prepare → 读 launchFile → 原生 create_agent → register。'
              '不要为正常启动反复读取入口源码、研究工具命名或只汇报计划；遇到具体工具错误才检查相关实现。'
              '第一轮应实际派出必要 worker，或报告具体 blocked 原因；任务不需要 worker 时直接给出有依据的结果。'
              '先核对 state 中是否已有对应 worker/已完成工单，复用它，不能重复创建。\n\n')
            full = execution + protocol + '\n\n' + role + '\n本次 run_id=' + rid + '\n状态文件=' + str(f) + '\n任务卡：\n' + json.dumps(card, ensure_ascii=False, indent=2)
            full += ('\n用户仅为本条需求明确选择团队，无需另行运行 start。丞相和你均已登记。后续普通提问不自动属于团队任务。'
              '\n首个必要 worker 实际登记后报告其真实 ID；不要把提交计划当成执行。只有缺少关键决定时才请求丞相裁决。正常阶段最终输出由自动入口回传丞相，不再主动发送重复汇报。确需回合中联系丞相时设 notifyOnFinish=false，避免结束类回调往返。'
              '\n按需使用 __PASEO_HOME__/bin/paseo-team prepare --run '+rid+' --role 岗位 --task-file 合同绝对路径 生成完整 launchFile；'
              '读取 launchFile，原样传给原生 create_agent，再 register 记录实际 worker。不得跳过岗位 skill 和权限边界。'
              '\n用 record --run '+rid+' --task-id 工单ID --result-file 结果文件 写任务状态；结果包含 status、evidence 数组和 summary。'
              '\n复用 state 中已有角色；不重跑 verified_done 工单。产物默认写到 '+str(artifacts)+' 下各自工单目录。')
            prompt = marker + '\n先实际读取 ' + str(prompt_file) + ' 和 ' + str(f) + '。你已登记为 coordinator，不再创建另一位协调员。读取最新 profiles 后按合同派工；关键决定向原生丞相汇报。'
            entry = {'version': 1, 'phase': 'prepared', 'coordinatorId': x['coordinatorId'],
                     'create': x['create'], 'prompt': prompt, 'marker': marker}
            state = {'schemaVersion': 1, 'run_id': rid, 'createdAt': now(), 'project': x['project'],
              'host': {'home': str(root.parent.parent)}, 'goalHash': hashlib.sha256(x['goal'].encode()).hexdigest(),
              'goalSource': str(r/'goal.txt'), 'options': {'ideas': 'auto', 'visual': 'auto'},
              'workspace': x['workspaceId'], 'artifactRoot': str(artifacts),
              'agents': {'lead': {'agentId': aid, 'binding': x['profiles']['lead'], 'parentAgentId': None,
                                 'actual': x.get('leadActual', {})}},
              'tasks': {}, 'status': 'running', 'decisions': [], 'usage': {'cost': 'unavailable'},
              'events': [{'at': now(), 'event': 'existing_lead_bound', 'agentId': aid}], 'autoEntry': entry}
            textfile(r/'goal.txt', x['goal']); textfile(prompt_file, full)
            atomic(r/'task-cards/bootstrap.json', card); atomic(f, state)
        if action == 'bind':
            child = x['child']; a = state['autoEntry']
            if (child['id'] != a['coordinatorId'] or child['labels'].get('paseo.parent-agent-id') != aid or
                child['cwd'] != state['project'] or child['workspaceId'] != state['workspace'] or child.get('archivedAt')):
                raise ValueError('Native parent/workspace mismatch')
            previous = state['agents'].get('coordinator')
            if previous and previous['agentId'] != child['id']: raise ValueError('Coordinator already replaced; do not overwrite')
            if not previous:
                state['agents']['coordinator'] = {'agentId': child['id'], 'parentAgentId': aid,
                  'binding': {'provider': child['provider']}, 'actual': child}
                state['events'].append({'at': now(), 'event': 'coordinator_auto_registered', 'agentId': child['id'], 'parent': aid})
            atomic(f, state)
        deliver_notice = False
        if action == 'notice':
            if state['agents'].get('coordinator',{}).get('agentId') == x['coordinatorId']:
                notices = state['autoEntry'].setdefault('notices',{})
                if x['noticeKey'] not in notices:
                    notices[x['noticeKey']] = now(); deliver_notice = True
                    state['events'].append({'at': now(), 'event': 'coordinator_notice_claimed', 'key': x['noticeKey']})
                    atomic(f,state)
        if action == 'phase':
            phase = x['phase']
            if phase not in ['creating','sending','dispatched','blocked','unknown']: raise ValueError('Bad bootstrap phase')
            state['autoEntry']['phase'] = phase
            state['events'].append({'at': now(), 'event': 'auto_entry_'+phase, 'reason': x.get('reason')})
            atomic(f, state)
        if action not in ['get','init','bind','phase','notice']: raise ValueError('Unknown operation')
        return {'exists': True, 'runId': rid, 'stateFile': str(f), 'teamFile': str(root/'team.txt'),
                'leadRoleFile': str(root/'roles/lead.txt'), 'deliverNotice':deliver_notice, **state['autoEntry'],
                'currentCoordinatorId':state['agents'].get('coordinator',{}).get('agentId'),
                'coordinatorSubstitute':state['agents'].get('coordinator',{}).get('substitute')}

if __name__ == '__main__':
    try:
        payload = json.load(sys.stdin)
        print(json.dumps(operate(sys.argv[1], payload['action'], payload['payload']), ensure_ascii=False))
    except Exception as e:
        print(type(e).__name__ + ': bootstrap state operation failed', file=sys.stderr); sys.exit(1)
