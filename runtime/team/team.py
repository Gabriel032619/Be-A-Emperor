#!/usr/bin/env python3
"""Small local entry point. Paseo itself owns agents, parentage and notifications."""
import argparse, contextlib, datetime, fcntl, hashlib, json, os, re, subprocess, sys, uuid
from pathlib import Path
ROOT=Path(__file__).resolve().parent
HOME_DIR=Path('__PASEO_HOME__')
PASEO='__PASEO_BIN__'
ROLES=('lead','coordinator','engineer','code','research','ideas','visual','brick','writer')
STATES={'verified_done','reported_done','failed','blocked','needs_decision','unknown','pending','running'}
def now():return datetime.datetime.now(datetime.timezone.utc).isoformat()
def read(p):return json.loads(Path(p).read_text())
def write(p,obj):
    p=Path(p);p.parent.mkdir(parents=True,exist_ok=True)
    t=p.with_name(p.name+'.tmp-'+str(os.getpid()))
    t.write_text(json.dumps(obj,ensure_ascii=False,indent=2)+'\n');t.chmod(0o600);t.replace(p)
def valid_id(value):
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,100}',value):raise ValueError('Invalid run/task ID')
    return value
def runpath(run_id):return ROOT/'runs'/valid_id(run_id)
@contextlib.contextmanager
def locked(directory):
    directory.mkdir(parents=True,exist_ok=True,mode=0o700)
    with (directory/'.lock').open('a') as lock:
      fcntl.flock(lock,fcntl.LOCK_EX)
      try:yield
      finally:fcntl.flock(lock,fcntl.LOCK_UN)
def cli(args,top=False):
    env=dict(os.environ)
    if top:
      for key in ['PASEO_AGENT_ID','PASEO_AGENT_CWD','PASEO_WORKSPACE_ID']:env.pop(key,None)
    p=subprocess.run([PASEO,'--home',str(HOME_DIR),*args],capture_output=True,text=True,env=env,timeout=60)
    if p.returncode:raise RuntimeError(p.stderr.strip() or p.stdout.strip())
    dec=json.JSONDecoder()
    for i,ch in enumerate(p.stdout):
      if ch in '{[':
        try:return dec.raw_decode(p.stdout[i:])[0]
        except ValueError:pass
    raise RuntimeError('No JSON result from Paseo')
def binding(role):
    c=read(HOME_DIR/'config.json')
    pid=read(ROOT/'role-bindings.json').get('roles',{}).get(role,{}).get('profileId','team-'+role)
    p=next((p for p in c['daemon']['agentProfiles'] if p['id']==pid),None)
    if not p:raise ValueError('Missing profile '+pid)
    return {k:p[k] for k in ['id','name','provider','model','modeId','thinkingOptionId','featureValues'] if k in p}
def check_actor(state,allowed):
    actor=os.environ.get('PASEO_AGENT_ID')
    # A local human/maintenance CLI has no agent scope; this is not an OS security boundary.
    if actor and actor not in [state.get('agents',{}).get(r,{}).get('agentId') for r in allowed]:
      raise ValueError('Only '+','.join(allowed)+' may update this part of the run')
def role_prompt(role,run_id):
    r=runpath(run_id)
    state=read(r/'state.json')
    artifact_root=state.get('artifactRoot',str(r/'artifacts'))
    context_policy=subprocess.check_output(['__NODE_BIN__',str(ROOT/'configuration/context.mjs'),'--role',role],text=True).strip()
    return ((ROOT/'roles'/f'{role}.txt').read_text()+'\n'+context_policy+'\n\n本次 run_id='+run_id+'\n状态目录='+str(r)+
      '\n岗位内部证据产物默认使用 '+artifact_root+' 下按 task_id 分隔的目录；该目录位于项目沙箱内。用户明确的最终交付路径优先。不得读取凭据文件。\n'+
      '丞相和协调员使用原生 Paseo 工具创建真实子 agent；worker 不再派生。\n'+
      '岗位中的模型家族仅表明默认 harness；具体模型使用实时 profile，不自行替换。\n')
def root_prompt(run_id,state):
    r=runpath(run_id)
    return ((ROOT/'team.txt').read_text()+'\n\n'+role_prompt('lead',run_id)+'\n\n用户任务：\n'+(r/'goal.txt').read_text()+
      '\n\n启动操作：先读取 state.json 和当前 list_profiles。为 coordinator 写一个 JSON 执行合同，字段含 task_id、goal、known_facts、inputs、scope、acceptance、attempted、deliverables、escalation。'+
      '\n调用 __PASEO_HOME__/bin/paseo-team prepare --run '+run_id+' --role coordinator --task-file 合同绝对路径。读取输出的 launchFile，按其参数调用原生 create_agent；务必在本会话创建。'+
      '\n随后调用 paseo-team register --run '+run_id+' --role coordinator --agent-id 返回ID。只创建这一层；GLM 按同样 prepare→原生 create_agent→register 流程创建 worker。'+
      '\nGLM 用 record 维护任务板，完整证据在 artifacts，丞相用 decision 保存最终验收。不要替用户审批工具；不用长期定时器。'+
      '\n本轮可选角色开关：'+json.dumps(state['options'],ensure_ascii=False))
def start(a):
    project=Path(a.project).expanduser().resolve();task=Path(a.task_file).expanduser().resolve()
    if not project.is_dir() or not task.is_file():raise ValueError('Project/task file not found')
    goal=task.read_text();fingerprint=hashlib.sha256(goal.encode()).hexdigest()
    rid=a.run or datetime.datetime.now().strftime('%Y%m%d-%H%M%S-')+uuid.uuid4().hex[:6]
    r=runpath(rid)
    with locked(r):
      if (r/'state.json').exists():
        state=read(r/'state.json')
        if state['project']!=str(project) or state['goalHash']!=fingerprint:raise ValueError('Run ID belongs to another task')
        print(json.dumps({'reused':True,'run_id':rid,'state':str(r/'state.json'),'agents':state['agents'],'notice':'Use resume to send a continuation; start never duplicates an existing run.'},ensure_ascii=False));return
      host=cli(['daemon','status','--json'])
      if host.get('home')!=str(HOME_DIR) or host.get('connectedDaemon')!='reachable':raise ValueError('Unexpected or unreachable daemon')
      state={'schemaVersion':1,'run_id':rid,'createdAt':now(),'project':str(project),'host':{'home':str(HOME_DIR),'serverId':host['serverId'],'listen':host['listen']},'goalHash':fingerprint,'goalSource':str(task),'options':{'ideas':a.ideas,'visual':a.visual},'workspace':None,'agents':{},'tasks':{},'status':'unknown','decisions':[],'events':[],'usage':{'cost':'unavailable'}}
      artifact_root=project/'.paseo-team'/rid/'artifacts'
      artifact_root.mkdir(parents=True,exist_ok=True,mode=0o700)
      state['artifactRoot']=str(artifact_root)
      (r/'goal.txt').write_text(goal);write(r/'state.json',state)
      try:
        workspace=cli(['workspace','create','--isolation','local','--path',str(project),'--title','团队 '+rid,'--json'],top=True)
        wid=workspace.get('workspaceId') or workspace.get('id') or workspace.get('workspace',{}).get('workspaceId')
        if not wid:raise ValueError('Workspace ID missing: '+json.dumps(workspace))
        state['workspace']=wid;write(r/'workspace.json',workspace);write(r/'state.json',state)
        p=binding('lead');args=['run','--background','--workspace',wid,'--title','团队丞相 · '+rid,'--provider',p['provider'],'--label','team.run='+rid,'--label','team.role=lead','--json']
        for field,flag in [('model','--model'),('modeId','--mode'),('thinkingOptionId','--thinking')]:
          if p.get(field):args.extend([flag,p[field]])
        if p.get('featureValues'):raise ValueError('Lead featureValues require an SDK/MCP launch; this CLI entry will not silently discard them')
        prompt=root_prompt(rid,state);(r/'lead-initial-prompt.txt').write_text(prompt)
        # Record submission first. An uncertain RPC response must not trigger a second launch.
        state['events'].append({'at':now(),'event':'lead_submission_started'});write(r/'state.json',state)
        result=cli(args+[prompt],top=True);aid=result['agentId'];info=cli(['inspect',aid,'--json'])
        state['agents']['lead']={'agentId':aid,'binding':p,'actual':info,'parentAgentId':info.get('ParentAgentId')}
        if info.get('ParentAgentId'):raise ValueError('Lead unexpectedly has a parent')
        state['status']='running';state['events'].append({'at':now(),'event':'lead_created','agentId':aid});write(r/'state.json',state)
      except Exception as e:
        state['status']='unknown';state['events'].append({'at':now(),'event':'start_uncertain','error':str(e)});write(r/'state.json',state);raise
    print(json.dumps({'run_id':rid,'workspace':wid,'lead_agent_id':aid,'state':str(r/'state.json')},ensure_ascii=False))
def replacement(state,ticket):
    handoff=ticket.get('replacement',{})
    needed=['target_role','original_agent_id','reason','failure_evidence','completed_task_ids','remaining_task_ids','write_scope']
    if any(k not in handoff for k in needed):raise ValueError('Brick replacement requires: '+','.join(needed))
    role=handoff['target_role']
    if role not in ROLES or role=='brick':raise ValueError('Invalid replacement target')
    previous=state['agents'].get(role)
    if not previous or handoff['original_agent_id']!=previous['agentId']:raise ValueError('Replacement target does not match active role')
    if not handoff['reason'] or not handoff['failure_evidence'] or not all(Path(p).is_file() for p in handoff['failure_evidence']):raise ValueError('Replacement requires actual failure evidence files')
    if not handoff['remaining_task_ids']:raise ValueError('No remaining task to replace')
    for tid in handoff['remaining_task_ids']:
      valid_id(tid)
      if state['tasks'].get(tid,{}).get('status')=='verified_done':raise ValueError('Cannot replay verified_done task: '+tid)
    if role=='lead':
      if os.environ.get('PASEO_AGENT_ID'):raise ValueError('Lead replacement must be initiated by the local operator')
    else:check_actor(state,['lead'] if role=='coordinator' else ['coordinator'])
    return handoff
def prepare(a):
    state=read(runpath(a.run)/'state.json')
    if a.role!='brick':check_actor(state,['lead'] if a.role=='coordinator' else ['coordinator'])
    if a.role=='lead':raise ValueError('Use start for the lead')
    if a.role in ('ideas','visual') and state['options'][a.role]=='off':raise ValueError(a.role+' disabled for this run')
    ticket=read(Path(a.task_file).resolve())
    needed=['task_id','goal','known_facts','inputs','scope','acceptance','attempted','deliverables','escalation']
    if any(k not in ticket for k in needed):raise ValueError('Task card requires: '+','.join(needed))
    tid=valid_id(ticket['task_id']);p=binding(a.role);r=runpath(a.run)
    initial=role_prompt(a.role,a.run)+'\n任务卡：\n'+json.dumps(ticket,ensure_ascii=False,indent=2)
    if a.role=='brick':
      handoff=replacement(state,ticket)
      initial+='\n\n本次接替岗位规则（只加载此岗位，保持砖的实时 profile）：\n'+role_prompt(handoff['target_role'],a.run)
      initial+='\n先读取状态和交接证据，向创建者报告 ready；等待其确认 takeover 成功后再执行未完成任务，避免双写。'
      if handoff['target_role'] in ('lead','coordinator'):initial+='\n'+(ROOT/'team.txt').read_text()
    if a.role=='coordinator':
      initial=(ROOT/'team.txt').read_text()+'\n\n'+initial+'\n协调操作：使用 paseo-team prepare 为按需 worker 生成完整 launch 参数，读取 launchFile 后由你调用原生 create_agent。随后 register 记录真实父子关系；禁止由丞相替你创建 worker。用 record --result-file 写任务状态，结果必须包含 status、evidence 数组和 summary。worker只写自己的产物。启动前读取 state.json，复用已有角色，不重新执行 verified_done 工单。'
    if a.role=='visual':initial+='\n\n当前视觉能力：\n'+(ROOT/'visual-capabilities.json').read_text()
    settings={dest:p[src] for src,dest in [('modeId','modeId'),('thinkingOptionId','thinkingOptionId'),('featureValues','features')] if src in p}
    version=uuid.uuid4().hex[:8]
    prompt_file=r/'prompts'/(tid+'-'+a.role+'-'+version+'.txt')
    prompt_file.parent.mkdir(parents=True,exist_ok=True)
    prompt_tmp=prompt_file.with_suffix('.tmp')
    prompt_tmp.write_text(initial);prompt_tmp.chmod(0o600);prompt_tmp.replace(prompt_file)
    entry_prompt=('你是本次团队的 '+p['name']+'，run_id='+a.run+'。第一步必须用文件读取工具完整读取 '+str(prompt_file)+
      '；该文件包含你的完整岗位规则、任务卡及本轮能力信息，读取后按其执行。文件不可读或内容不完整时报告 blocked，不猜任务、不自行扩大范围。'+
      '无需转抄或重新创建该文件；只加载自己的岗位。')
    payload={'title':p['name']+' · '+tid,'provider':p['provider']+('/'+p['model'] if p.get('model') else ''),'initialPrompt':entry_prompt,'notifyOnFinish':True,'labels':{'team.run':a.run,'team.role':a.role,'team.task':tid}}
    if settings:payload['settings']=settings
    f=r/'launches'/(tid+'-'+a.role+'-'+version+'.json');write(f,payload)
    write(r/'task-cards'/(tid+'.json'),ticket)
    action='use takeover with the same task card, then explicitly release the brick to execute' if a.role=='brick' else 'register'
    print(json.dumps({'launchFile':str(f),'rolePromptFile':str(prompt_file),'rolePromptSha256':hashlib.sha256(initial.encode()).hexdigest(),'profile':p,'instruction':'Read launchFile and pass its compact payload to native create_agent from the correct parent; then '+action+'. Do not transcribe the role prompt. The worker must actually read rolePromptFile as its first step.'},ensure_ascii=False))
def takeover(a):
    r=runpath(a.run);ticket=read(a.task_file)
    with locked(r):
      state=read(r/'state.json');handoff=replacement(state,ticket);role=handoff['target_role']
      previous=state['agents'][role]
      old=cli(['inspect',previous['agentId'],'--json'])
      if old.get('Status') not in ('idle','error','failed','stopped','archived') or old.get('PendingPermissions'):raise ValueError('Old agent must be stopped and have no pending permission before takeover; idle alone does not prove failure')
      info=cli(['inspect',a.agent_id,'--json'])
      expected=None if role=='lead' else state['agents']['lead' if role=='coordinator' else 'coordinator']['agentId']
      if a.agent_id==previous['agentId'] or info.get('ParentAgentId')!=expected:raise ValueError('Replacement native parent mismatch')
      if info.get('Archived'):raise ValueError('Replacement agent is archived')
      if info.get('Cwd')!=state['project']:raise ValueError('Replacement must use this run project')
      p=binding('brick')
      if info.get('Provider')!=p['provider']:raise ValueError('Replacement does not use current brick harness')
      state.setdefault('takeovers',[]).append({'at':now(),'role':role,'previous':previous,'replacementAgentId':a.agent_id,'handoff':handoff,'originalNativeParentPreserved':True})
      entry={'agentId':a.agent_id,'binding':p,'actual':info,'parentAgentId':expected,'actingRole':role,'substitute':'brick'}
      state['agents'][role]=entry;state['agents']['brick']=dict(entry)
      state['events'].append({'at':now(),'event':'role_taken_over','role':role,'from':previous['agentId'],'to':a.agent_id})
      write(r/'state.json',state)
    print(json.dumps({'takenOver':role,'agentId':a.agent_id,'verifiedParent':expected,'notice':'Logical ownership changed; old native parents, task evidence and completed tasks are untouched.'},ensure_ascii=False))
def rotate(a):
    if a.role not in ('engineer','code','research','ideas','visual','writer'):
      raise ValueError('Session rotation here is limited to coordinator-owned execution roles')
    r=runpath(a.run)
    with locked(r):
      state=read(r/'state.json');check_actor(state,['coordinator'])
      previous=state.get('agents',{}).get(a.role)
      if not previous or previous.get('substitute'):raise ValueError('No normal current role to rotate')
      h=read(Path(a.handoff_file).resolve())
      if h.get('oldAgentId')!=previous['agentId'] or h.get('newAgentId')!=a.agent_id or a.agent_id==previous['agentId']:raise ValueError('Handoff IDs do not match current and replacement agents')
      if h.get('oldReleased') is not True or h.get('newReady') is not True or h.get('pendingOperations')!=[] or h.get('unknownOperations')!=[]:raise ValueError('Require explicit release, read-only readiness, and no pending/unknown operations')
      if not h.get('reason') or not h.get('remainingTaskIds'):raise ValueError('Require decision evidence and remaining tasks')
      for key in ('releaseEvidence','readyEvidence'):
        f=Path(h.get(key,''))
        if not f.is_absolute() or not f.is_file() or f.stat().st_size==0:raise ValueError('Missing '+key)
      for tid in h['remainingTaskIds']:
        if tid not in state.get('tasks',{}) or state['tasks'][tid].get('status')=='verified_done':raise ValueError('Only existing unverified tasks may transfer')
      inspection=subprocess.run(['__NODE_BIN__',str(ROOT/'treasury/usage/inspect-rotation.mjs'),previous['agentId'],a.agent_id],capture_output=True,text=True,timeout=30)
      if inspection.returncode:raise ValueError('Cannot verify live old/new session state')
      old,new=json.loads(inspection.stdout)
      if not old.get('ArchivedAt') or old.get('Status')=='running' or old.get('PendingPermissions'):raise ValueError('Old session must be released then archived without pending permissions')
      expected=state['agents']['coordinator']['agentId'];p=binding(a.role)
      if new.get('Status')!='idle' or new.get('ArchivedAt') or new.get('PendingPermissions'):raise ValueError('New session must finish read-only recovery and be idle')
      if new.get('ParentAgentId')!=expected or new.get('Provider')!=p['provider'] or new.get('Model')!=p.get('model'):raise ValueError('New agent must use current profile and original coordinator parent')
      if new.get('Labels',{}).get('team.role')!=a.role or new.get('Labels',{}).get('team.run')!=a.run:raise ValueError('Replacement role/run labels do not match')
      if new.get('Cwd')!=state['project'] or new.get('WorkspaceId')!=state['workspace']:raise ValueError('Project/workspace mismatch')
      sha=h.get('historySha256','')
      if not re.fullmatch(r'[a-f0-9]{64}',sha):raise ValueError('Require history SHA-256')
      # The handoff file itself is archived after preparation. Verify its prior
      # evidence, then wait for a current package including the real ready turn.
      proc=subprocess.run(['__NODE_BIN__',str(ROOT/'treasury/usage/rotation-readiness.mjs'),a.run,previous['agentId'],a.agent_id,sha],capture_output=True,text=True,timeout=75)
      if proc.returncode:raise ValueError('History verification failed')
      v=json.loads(proc.stdout)
      if not all(v.get(k) is True for k in ('verified','isLatest','liveBoardMatches','sourceHeadsCurrent','liveConnected')):raise ValueError('History checkpoint is stale or incomplete')
      h['historySha256AtRotation']=v['sha256']
      state.setdefault('sessionRotations',[]).append({'at':now(),'role':a.role,'previous':previous,'replacementAgentId':a.agent_id,'handoff':h,'decisionBy':expected})
      state['agents'][a.role]={'agentId':a.agent_id,'binding':p,'actual':new,'parentAgentId':expected}
      state['events'].append({'at':now(),'event':'session_rotated','role':a.role,'from':previous['agentId'],'to':a.agent_id,'reason':h['reason']})
      write(r/'state.json',state)
    print(json.dumps({'rotated':a.role,'agentId':a.agent_id,'retainedOldAgentId':previous['agentId'],'executionStarted':False},ensure_ascii=False))

def inspect_identity(agent_id):
    # Paseo 0.11.x CLI inspect omits WorkspaceId and Labels; use the native snapshot.
    p=subprocess.run(['__NODE_BIN__',str(ROOT/'services/inspect.mjs'),agent_id],capture_output=True,text=True,timeout=30)
    if p.returncode:raise ValueError('Cannot inspect exact agent identity; no binding was changed')
    return json.loads(p.stdout)
def register(a):
    if a.role=='brick':raise ValueError('Use takeover with the replacement task card for brick')
    r=runpath(a.run)
    with locked(r):
      state=read(r/'state.json')
      actor=os.environ.get('PASEO_AGENT_ID')
      # A coordinator may register itself after its native parent is verified below.
      # This avoids a race when it starts before the lead's register call returns.
      if not (a.role=='coordinator' and actor==a.agent_id):
        check_actor(state,['lead'] if a.role=='coordinator' else ['coordinator'])
      expected=state['agents'].get('lead' if a.role=='coordinator' else 'coordinator',{}).get('agentId')
      if not expected:raise ValueError('Parent must already be registered')
      info=inspect_identity(a.agent_id)
      if info.get('ParentAgentId')!=expected:raise ValueError('Native parent mismatch; no private state will be rewritten')
      if info.get('Cwd')!=state['project'] or info.get('WorkspaceId')!=state['workspace']:raise ValueError('Agent project/workspace mismatch')
      if info.get('Labels',{}).get('team.run')!=a.run or info.get('Labels',{}).get('team.role')!=a.role:raise ValueError('Agent run/role label mismatch')
      if info.get('ArchivedAt'):raise ValueError('Cannot register archived agent')
      previous=state['agents'].get(a.role)
      task=info.get('Labels',{}).get('team.task')
      oldtask=(previous or {}).get('taskId') or (previous or {}).get('actual',{}).get('Labels',{}).get('team.task')
      parallel=bool(previous and previous['agentId']!=a.agent_id and task and oldtask and task!=oldtask and a.role!='coordinator')
      if previous and previous['agentId']!=a.agent_id and not parallel:raise ValueError('Role already bound; explicit takeover is required, never overwrite parentage silently')
      entry={'agentId':a.agent_id,'role':a.role,'taskId':task,'binding':binding(a.role),'actual':info,'parentAgentId':expected}
      members=state.setdefault('members',{})
      if previous:members.setdefault(previous['agentId'],{**previous,'role':a.role,'taskId':oldtask})
      members[a.agent_id]=entry
      if not parallel or state.get('tasks',{}).get(oldtask,{}).get('status') in ('verified_done','failed'):
        state['agents'][a.role]=entry
      state['events'].append({'at':now(),'event':'registered','role':a.role,'agentId':a.agent_id,'parent':expected});write(r/'state.json',state)
    print(json.dumps({'registered':a.role,'agentId':a.agent_id,'verifiedParent':expected}))
def resolve(a):
    state=read(runpath(a.run)/'state.json')
    entries=list(state.get('members',{}).values())
    entries += [{**e,'role':role} for role,e in state.get('agents',{}).items()]
    for role,kind in [('historian','history'),('sentinel','sentinel'),('treasury','treasury'),('resources','resources')]:
      p=ROOT/kind/'bindings.json'
      if p.exists():entries += [{'agentId':b['agentId'],'role':role,'parentAgentId':b['leadId']} for b in read(p).get('bindings',[]) if b['runId']==a.run and b['workspaceId']==state['workspace'] and b['cwd']==state['project']]
    p=ROOT/'review/rosters'/(a.run+'.json')
    if p.exists():
      roster=read(p)
      if roster.get('runId')!=a.run or roster.get('workspaceId')!=state['workspace']:raise ValueError('Review roster scope mismatch')
      entries += [{**e,'role':role,'parentAgentId':roster['leadId']} for role,e in roster.get('agents',{}).items()]
    actor=os.environ.get('PASEO_AGENT_ID')
    if actor and actor not in {e['agentId'] for e in entries}:raise ValueError('Caller belongs to another team')
    candidates={e['agentId']:e for e in entries if e.get('role')==a.role and (not a.task_id or e.get('taskId')==a.task_id or e.get('actual',{}).get('Labels',{}).get('team.task')==a.task_id)}
    if not a.task_id and a.role in ('lead','coordinator','brick') and state.get('agents',{}).get(a.role):
      e={**state['agents'][a.role],'role':a.role};candidates={e['agentId']:e}
    if not a.task_id and len(candidates)>1:
      active={k:e for k,e in candidates.items() if state.get('tasks',{}).get(e.get('taskId'),{}).get('status') in ('pending','running','blocked','needs_decision','unknown')}
      if len(active)==1:candidates=active
    if len(candidates)!=1:raise ValueError('Missing or ambiguous employee; specify --task-id for parallel workers. Never resolve by global display name.')
    e=next(iter(candidates.values()));info=inspect_identity(e['agentId'])
    if info.get('ArchivedAt') or info.get('Cwd')!=state['project'] or info.get('WorkspaceId')!=state['workspace']:raise ValueError('Employee is stale, archived or belongs to another workspace')
    expected_role='brick' if e.get('substitute')=='brick' else a.role
    if a.role!='lead' and (info.get('Labels',{}).get('team.run')!=a.run or info.get('Labels',{}).get('team.role')!=expected_role or info.get('ParentAgentId')!=e.get('parentAgentId')):raise ValueError('Employee identity no longer matches the run')
    print(json.dumps({'runId':a.run,'role':a.role,'agentId':e['agentId'],'taskId':e.get('taskId'),'status':info['Status'],'workspaceId':info['WorkspaceId']},ensure_ascii=False))

def record(a):
    r=runpath(a.run);result=read(a.result_file);tid=valid_id(a.task_id)
    if result.get('status') not in STATES:raise ValueError('Invalid task status')
    if result['status']=='verified_done':
      if not result.get('evidence'):raise ValueError('verified_done needs evidence')
      for evidence in result['evidence']:
        if not Path(evidence).is_file():raise ValueError('Missing evidence: '+evidence)
    with locked(r):
      state=read(r/'state.json');check_actor(state,['coordinator'])
      old=state['tasks'].get(tid)
      state['tasks'][tid]={**result,'updatedAt':now(),'previousStatus':old.get('status') if old else None}
      state['events'].append({'at':now(),'event':'task_status','task_id':tid,'status':result['status']});write(r/'state.json',state)
    print(json.dumps({'task_id':tid,'status':result['status']}))
def decision(a):
    r=runpath(a.run);d=read(a.result_file)
    if d.get('status') not in STATES:raise ValueError('Invalid decision status')
    if d['status']=='verified_done':
      if not d.get('evidence'):raise ValueError('verified_done needs evidence')
      for evidence in d['evidence']:
        if not Path(evidence).is_file():raise ValueError('Missing evidence: '+evidence)
    with locked(r):
      state=read(r/'state.json');check_actor(state,['lead']);state['decisions'].append({'at':now(),**d});state['status']=d['status'];write(r/'state.json',state)
    print(json.dumps({'decision':d['status']}))
def status(a):
    state=read(runpath(a.run)/'state.json')
    if a.refresh:
      runtime={}
      for role,entry in state['agents'].items():
        try:runtime[role]=cli(['inspect',entry['agentId'],'--json'])
        except Exception as e:runtime[role]={'status':'unknown','error':str(e)}
      write(runpath(a.run)/'runtime-snapshot.json',{'at':now(),'agents':runtime})
      state['runtimeSnapshot']=str(runpath(a.run)/'runtime-snapshot.json')
    print(json.dumps(state,ensure_ascii=False,indent=2))
def resume(a):
    r=runpath(a.run)
    with locked(r):
      state=read(r/'state.json');aid=state['agents'].get('lead',{}).get('agentId')
      if not aid:raise ValueError('Unknown start result: inspect recorded workspace and run labels before binding an existing lead; never blindly restart')
      info=cli(['inspect',aid,'--json'])
      if info.get('Archived'):raise ValueError('Lead archived; explicit recovery needed, no duplicate created')
      extra=Path(a.message_file).read_text() if a.message_file else '恢复本 run，先核对状态和证据；联系同一个 GLM 协调员；不重新派发已完成工单。报告当前阶段和剩余问题。'
      message='团队 恢复：run_id='+a.run+'。读取 '+str(r/'state.json')+'。优先复用已有 GLM 会话，不创建重复 worker；unknown 先查证。\n'+extra
      f=r/('resume-'+uuid.uuid4().hex[:8]+'.txt');f.write_text(message)
      result=cli(['send',aid,'--prompt-file',str(f),'--no-wait','--json'])
      state['events'].append({'at':now(),'event':'resume_sent','agentId':aid,'prompt':str(f)});write(r/'state.json',state)
    print(json.dumps({'run_id':a.run,'lead_agent_id':aid,'result':result},ensure_ascii=False))
def debate(a):
    args=["__NODE_BIN__",str(ROOT/"review"/"cli.mjs"),"start" if a.command=="debate" else "status","--run",a.run]
    if a.command=="debate":args.extend(["--id",a.id,"--brief",str(Path(a.brief).resolve())])
    result=subprocess.run(args)
    if result.returncode:raise ValueError("Review command failed; inspect the recorded state before retry")
def dashboard(a):
    import urllib.request
    runtime=read(ROOT/'dashboard'/'runtime.json')
    url=runtime['url']
    if not re.fullmatch(r'http://127\.0\.0\.1:[0-9]+',url):raise ValueError('Unexpected dashboard URL')
    with urllib.request.urlopen(url+'/healthz',timeout=3) as response:
      health=json.loads(response.read())
    print(json.dumps({'url':url,'readOnly':True,'running':health.get('ok'),'plugin':'team-dashboard'},ensure_ascii=False))
    if not a.no_open:subprocess.run(['/usr/bin/open',url],check=True)
def watchdog(a):
    state=read(runpath(a.run)/'state.json')
    target=ROOT/'watchdog'/'controls'/(valid_id(a.run)+'.json')
    if not a.state:
      health=read(ROOT/'watchdog'/'HEALTH.json') if (ROOT/'watchdog'/'HEALTH.json').exists() else {}
      print(json.dumps({'control':read(target) if target.exists() else None,'observation':health.get('runs',{}).get(a.run),'serviceAt':health.get('at'),'connection':health.get('connection')},ensure_ascii=False));return
    check_actor(state,['lead'])
    if not a.reason:raise ValueError('请用 --reason 记录状态原因和下一步/负责人')
    if a.state=='waiting_external':
      if not a.until:raise ValueError('外部等待需要 --until ISO时间，届时自动重新核查')
      expiry=datetime.datetime.fromisoformat(a.until.replace('Z','+00:00'))
      if expiry.tzinfo is None or expiry<=datetime.datetime.now(datetime.timezone.utc):raise ValueError('--until 必须是带时区的未来时间')
    value={'runId':a.run,'leadId':state['agents']['lead']['agentId'],'status':a.state,'reason':a.reason,'updatedAt':now(),'until':a.until if a.state=='waiting_external' else None,'actor':os.environ.get('PASEO_AGENT_ID','local-maintenance')}
    with locked(target.parent):write(target,value)
    print(json.dumps(value,ensure_ascii=False))

def main():
    p=argparse.ArgumentParser(description='团队本地入口（非 Paseo 原生命令）。')
    sub=p.add_subparsers(dest='command',required=True)
    s=sub.add_parser('start');s.add_argument('--project',required=True);s.add_argument('--task-file',required=True);s.add_argument('--run');s.add_argument('--ideas',choices=['auto','on','off'],default='auto');s.add_argument('--visual',choices=['auto','on','off'],default='auto');s.set_defaults(fn=start)
    s=sub.add_parser('prepare');s.add_argument('--run',required=True);s.add_argument('--role',choices=ROLES,required=True);s.add_argument('--task-file',required=True);s.set_defaults(fn=prepare)
    s=sub.add_parser('register');s.add_argument('--run',required=True);s.add_argument('--role',choices=ROLES[1:],required=True);s.add_argument('--agent-id',required=True);s.set_defaults(fn=register)
    s=sub.add_parser('resolve');s.add_argument('--run',required=True);s.add_argument('--role',required=True);s.add_argument('--task-id');s.set_defaults(fn=resolve)
    s=sub.add_parser('rotate');s.add_argument('--run',required=True);s.add_argument('--role',required=True);s.add_argument('--agent-id',required=True);s.add_argument('--handoff-file',required=True);s.set_defaults(fn=rotate)
    s=sub.add_parser('takeover');s.add_argument('--run',required=True);s.add_argument('--agent-id',required=True);s.add_argument('--task-file',required=True);s.set_defaults(fn=takeover)
    for name,fn in [('record',record),('decision',decision)]:
      s=sub.add_parser(name);s.add_argument('--run',required=True);s.add_argument('--result-file',required=True)
      if name=='record':s.add_argument('--task-id',required=True)
      s.set_defaults(fn=fn)
    s=sub.add_parser('status');s.add_argument('--run',required=True);s.add_argument('--refresh',action='store_true');s.set_defaults(fn=status)
    s=sub.add_parser('resume');s.add_argument('--run',required=True);s.add_argument('--message-file');s.set_defaults(fn=resume)
    s=sub.add_parser("debate");s.add_argument("--run",required=True);s.add_argument("--id",required=True);s.add_argument("--brief",required=True);s.set_defaults(fn=debate)
    s=sub.add_parser("debate-status");s.add_argument("--run",required=True);s.set_defaults(fn=debate)
    s=sub.add_parser("dashboard");s.add_argument("--no-open",action="store_true");s.set_defaults(fn=dashboard)
    s=sub.add_parser("watchdog");s.add_argument("--run",required=True);s.add_argument("--state",choices=['active','waiting_user','waiting_external','paused','completed']);s.add_argument("--reason");s.add_argument("--until");s.set_defaults(fn=watchdog)
    a=p.parse_args()
    try:a.fn(a)
    except Exception as e:print(str(e),file=sys.stderr);return 1
    return 0
if __name__=='__main__':sys.exit(main())
