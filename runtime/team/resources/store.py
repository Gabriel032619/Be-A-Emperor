#!/usr/bin/env python3
"""Private experiment registry. Never return private fields in catalog actions."""
import datetime, fcntl, json, os, re, sys, tempfile
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from notes import read_notes,resolve_notes

FIELDS = {'api': {'url', 'key', 'model'}, 'ssh': {'host', 'port', 'user', 'identityFile', 'password'},
          'github': {'url', 'token'}, 'data': {'path', 'url', 'token'}}
REQUIRED = {'api': {'url', 'key'}, 'ssh': {'host', 'user'}, 'github': {'url'}, 'data': set()}
ENV = {'api': {'url': 'EXPERIMENT_API_URL', 'key': 'EXPERIMENT_API_KEY', 'model': 'EXPERIMENT_MODEL'},
       'ssh': {'host': 'EXPERIMENT_SSH_HOST', 'port': 'EXPERIMENT_SSH_PORT', 'user': 'EXPERIMENT_SSH_USER', 'identityFile': 'EXPERIMENT_SSH_IDENTITY_FILE', 'password': 'EXPERIMENT_SSH_PASSWORD'},
       'github': {'url': 'EXPERIMENT_GITHUB_URL', 'token': 'GH_TOKEN'},
       'data': {'path': 'EXPERIMENT_DATA_PATH', 'url': 'EXPERIMENT_DATA_URL', 'token': 'EXPERIMENT_DATA_TOKEN'}}
def ident(s):
    if not isinstance(s,str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,100}',s): raise ValueError('invalid identifier')
    return s
def public_text(s):
    if not isinstance(s,str) or len(s)>160 or re.search(r'[\r\n\x00]|https?://|sk-|gh[pousr]_|github_pat_|PRIVATE KEY',s): raise ValueError('metadata must be a short non-secret label')
    return s
def secure(p, directory=False):
    if p.is_symlink(): raise ValueError('private path cannot be a symlink')
    if p.exists() and (p.stat().st_uid!=os.getuid() or p.stat().st_mode & 0o077): raise ValueError('private path must be owned by current user with mode 0700/0600')
def metadata(r):
    private=r['private'];missing=sorted(REQUIRED[r['kind']]-{k for k,v in private.items() if v})
    if r['kind']=='data' and not (private.get('path') or private.get('url')):missing.append('path_or_url')
    return {k:r[k] for k in ['id','kind','label','purpose','enabled','updatedAt']} | {'configured':not missing,'missingFields':missing,'observation':r.get('observation',{'status':'unknown','reason':'none','at':None}), 'connectivity':'not_probed_by_registry'}
def operate(root, run, action, args, actor=None):
    root=Path(root); run=ident(run)
    board=json.loads((root/'runs'/run/'state.json').read_text())
    if board.get('run_id')!=run: raise ValueError('run mismatch')
    if actor:
        ids={v.get('agentId') for group in ['agents','members'] for v in board.get(group,{}).values()}
        if actor not in ids: raise ValueError('caller belongs to another team')
    folder=root/'resources'/'private';folder.mkdir(parents=True,exist_ok=True,mode=0o700);secure(folder,True)
    vault=folder/'resources.secrets.json';lock=folder/'.lock';secure(vault);secure(lock)
    fd=os.open(lock,os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'a') as handle:
        fcntl.flock(handle,fcntl.LOCK_EX)
        data=json.loads(vault.read_text()) if vault.exists() else {'schemaVersion':1,'runs':{}}
        rows=data['runs'].get(run,{})
        if action=='read_notes':
            if actor and actor!=board.get('agents',{}).get('resources',{}).get('agentId'):raise ValueError('only this run steward may interpret notes')
            return read_notes(root,run)[0]
        notes_import=action=='register_notes'
        if notes_import:
            if actor and actor!=board.get('agents',{}).get('resources',{}).get('agentId'):raise ValueError('only this run steward may register notes')
            args=resolve_notes(root,run,args);action='put'
        if action=='list':
            kind=args.get('kind');return {'runId':run,'resources':[metadata(r) for r in rows.values() if not kind or r['kind']==kind][:20],'total':len(rows)}
        rid=ident(args.get('id'));r=rows.get(rid);changed=False
        if action=='put':
            if actor and not notes_import:raise ValueError('credential writes require local operator import; never send credentials through a model')
            kind=args['kind'];private=args.get('private',{})
            if kind not in FIELDS or not isinstance(private,dict) or set(private)-FIELDS[kind]:raise ValueError('invalid resource fields')
            for k,v in private.items():
                if not isinstance(v,str) or not v or len(v)>4096 or re.search(r'[\r\n\x00]',v):raise ValueError('invalid private value; use an identity file reference for SSH')
            for k in ['url']:
                if private.get(k):
                    from urllib.parse import urlsplit
                    u=urlsplit(private[k])
                    if u.scheme not in ['http','https','ssh'] or not u.hostname or u.password or u.query or u.fragment or (kind!='github' and u.username):raise ValueError('store URL and credential separately')
            for k in ['path','identityFile']:
                if private.get(k) and not Path(private[k]).is_absolute():raise ValueError('file reference must be absolute')
            r={'id':rid,'kind':kind,'label':public_text(args.get('label',rid)),'purpose':public_text(args.get('purpose','')),'enabled':args.get('enabled',True) is True,'private':private,'updatedAt':datetime.datetime.now(datetime.timezone.utc).isoformat()}
            rows[rid]=r;changed=True
        elif not r:raise ValueError('resource not found in this run')
        elif action=='report':
            if actor and actor!=board.get('agents',{}).get('resources',{}).get('agentId'):raise ValueError('only this run resource steward may record observations')
            if args.get('status') not in ['available','unavailable','unknown'] or args.get('reason') not in ['none','authorization','quota','timeout','not_found','other']:raise ValueError('invalid observation')
            r['observation']={'status':args['status'],'reason':args['reason'],'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'source':'steward_report' if actor else 'operator_report'};changed=True
        elif action=='environment':
            if not r['enabled'] or not metadata(r)['configured']:raise ValueError('resource disabled or incomplete')
            return {ENV[r['kind']][k]:v for k,v in r['private'].items()}
        elif action!='check':raise ValueError('unknown action')
        if changed:
            data['runs'][run]=rows
            fd,tmp=tempfile.mkstemp(prefix='.vault-',dir=folder)
            try:
                with os.fdopen(fd,'w') as out:json.dump(data,out,ensure_ascii=False,indent=2);out.write('\n');out.flush();os.fsync(out.fileno())
                os.chmod(tmp,0o600);os.replace(tmp,vault)
            finally:
                if os.path.exists(tmp):os.unlink(tmp)
        return metadata(r)
if __name__=='__main__':
    try:
        req=json.load(sys.stdin);result=operate(sys.argv[1],req['runId'],req['action'],req.get('args',{}),os.environ.get('PASEO_AGENT_ID'));print(json.dumps(result,ensure_ascii=False))
    except Exception:
        print(json.dumps({'error':'resource request refused; check run binding, resource ID, field format and private file permissions'}));sys.exit(1)
