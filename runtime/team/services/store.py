#!/usr/bin/env python3
"""Atomic service registry writes using the same flock as team.py."""
import json,sys,fcntl,os,re
from pathlib import Path
root=Path(sys.argv[1]);payload=json.load(sys.stdin)
def read(p):return json.loads(p.read_text())
def write(p,d):
    p.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
    t=p.with_name(p.name+'.'+str(os.getpid())+'.tmp');t.write_text(json.dumps(d,ensure_ascii=False,indent=2)+'\n');t.chmod(0o600);t.replace(p)
role=payload['role'];kind={'historian':'history','sentinel':'sentinel','resources':'resources'}[role]
b=payload['binding'];rid=b['runId']
if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,100}',rid):raise ValueError('invalid run')
run=root/'runs'/rid
with (run/'.lock').open('a') as lock:
    fcntl.flock(lock,fcntl.LOCK_EX)
    s=read(run/'state.json')
    if (s['run_id'],s['workspace'],s['project'],s['agents']['lead']['agentId'])!=(rid,b['workspaceId'],b['cwd'],b['leadId']):raise ValueError('binding scope changed')
    actor=os.environ.get('PASEO_AGENT_ID')
    if actor and actor!=b['leadId']:raise ValueError('only lead/local maintenance may bind service')
    existing=s['agents'].get(role)
    if existing and existing['agentId']!=b['agentId']:raise ValueError('role already assigned; explicit handoff required')
    folder=root/kind;folder.mkdir(parents=True,exist_ok=True)
    with (folder/'.bindings.lock').open('a') as bl:
        fcntl.flock(bl,fcntl.LOCK_EX)
        file=folder/'bindings.json';data=read(file) if file.exists() else {'bindings':[]}
        old=[x for x in data['bindings'] if x['runId']==rid]
        if len(old)>1:raise ValueError('duplicate run bindings')
        if old:
            for k in ['leadId','workspaceId','cwd','agentId']:
                if old[0].get(k) and old[0][k]!=b[k]:raise ValueError('refusing to overwrite existing binding '+k)
        if any(x.get('agentId')==b['agentId'] and x['runId']!=rid for x in data['bindings']):raise ValueError('service belongs to another run')
        merged={**(old[0] if old else {}),**b}
        new=[merged if x['runId']==rid else x for x in data['bindings']]
        if not old:new.append(merged)
        if new!=data['bindings']:data['bindings']=new;write(file,data)
    if payload['action']=='register' and role=='resources':
        sys.path.insert(0,str(root/'resources'))
        from notes import ensure_notes
        ensure_notes(root,rid)
    if payload['action']=='register':
        a=payload['agent'];labels=a.get('labels',{})
        if (a['id'],a['cwd'],a['workspaceId'],labels.get('team.run'),labels.get('team.role'),labels.get('paseo.parent-agent-id'))!=(b['agentId'],b['cwd'],b['workspaceId'],rid,role,b['leadId']) or a.get('archivedAt'):raise ValueError('live service identity mismatch')
        if not existing:
            s['agents'][role]={'agentId':a['id'],'binding':payload['profile'],'parentAgentId':b['leadId'],'actual':{k:a.get(k) for k in ['id','cwd','workspaceId','provider','model','labels','createdAt']}}
            s.setdefault('events',[]).append({'at':payload['at'],'event':'service_bound','role':role,'agentId':a['id']})
            write(run/'state.json',s)
print(json.dumps({'bound':rid,'role':role,'agentId':b['agentId']}))
