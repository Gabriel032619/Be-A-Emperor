#!/usr/bin/env python3
"""Defaults to a read-only plan. --apply --enable-plugins requires explicit user approval."""
import argparse, copy, datetime, json, os, shutil, subprocess, sys
from pathlib import Path

ALIAS = 'team-lead-auto'
PLUGIN = 'team-direct-entry'
NOTE = ' 按次团队入口：普通提问默认单人；/team 需求 仅为本次启用团队，/solo 问题 明确单人。也支持消息开头【团队】/【单人】；具体模型保持用户选择。'
SCHEMA = '__CLI_ROOT__/node_modules/@getpaseo/server/dist/server/server/persisted-config.js'

def cli(*args):
    p = subprocess.run(['__PASEO_BIN__', *args], text=True, capture_output=True, timeout=90)
    if p.returncode: raise RuntimeError('Paseo command failed: ' + ' '.join(args[:2]))
    return json.loads(p.stdout)
def atomic(path, obj):
    tmp = path.with_name(path.name + '.tmp-' + str(os.getpid()))
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + '\n'); tmp.chmod(0o600); tmp.replace(path)
def candidate(config, bindings):
    c, b = copy.deepcopy(config), copy.deepcopy(bindings)
    pid = b['roles']['lead']['profileId']
    p = next(x for x in c['daemon']['agentProfiles'] if x['id'] == pid)
    if p['provider'] not in ('claude', ALIAS): raise ValueError('Lead harness changed; inspect before activation')
    alias = {'extends':'claude','label':'Claude · 丞相（按次团队）','paseoTools':{'enabled':True}}
    existing = c['agents']['providers'].get(ALIAS)
    if existing is not None and existing != alias: raise ValueError('Unowned provider alias collision')
    c['agents']['providers'][ALIAS] = alias
    p['provider'] = ALIAS
    if NOTE not in p.get('notes',''): p['notes'] = p.get('notes','') + NOTE
    b['roles']['lead']['provider'] = ALIAS
    c['pluginsEnabled'] = True
    # All user model/mode/thinking/feature choices and all other profiles must survive.
    for old, new in zip(config['daemon']['agentProfiles'], c['daemon']['agentProfiles']):
        allowed = {'provider','notes'} if old['id'] == pid else set()
        assert {k:v for k,v in old.items() if k not in allowed} == {k:v for k,v in new.items() if k not in allowed}
    return c, b

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--apply',action='store_true');ap.add_argument('--enable-plugins',action='store_true')
    ap.add_argument('--adopt-existing');ap.add_argument('--project');a=ap.parse_args()
    host=cli('daemon','status','--json'); home=Path(host['home']);root=home/'teams/team'
    if not host['daemonVersion'].startswith('0.11.'): raise ValueError('Only reviewed Paseo 0.11.x APIs are supported')
    cp=home/'config.json'; bp=root/'role-bindings.json'
    config=json.loads(cp.read_text());bindings=json.loads(bp.read_text());c,b=candidate(config,bindings)
    code="import fs from 'node:fs';import {PersistedConfigSchema} from '"+SCHEMA+"';const r=PersistedConfigSchema.safeParse(JSON.parse(fs.readFileSync(0,'utf8')));if(!r.success){console.error(JSON.stringify(r.error.issues.map(x=>({path:x.path,message:x.message}))));process.exit(1)}"
    subprocess.run(['__NODE_BIN__','--input-type=module','-e',code],input=json.dumps(c),text=True,check=True)
    targets_path=root/'direct-entry-targets.json';targets=json.loads(targets_path.read_text()) if targets_path.exists() else {'existingLeads':{}}
    if a.adopt_existing:
        if not a.project:raise ValueError('--project is required for explicit existing-lead adoption')
        snap=cli('inspect',a.adopt_existing,'--json')
        if (snap.get('Cwd') != a.project or snap.get('Provider') != 'claude' or
            snap.get('ParentAgentId') or snap.get('Archived') or snap.get('PendingPermissions')):
            raise ValueError('Existing lead identity or permission state does not match the reviewed target')
        targets['existingLeads'][a.adopt_existing]=a.project
    plan={'mode':'apply' if a.apply else 'dry_run','home':str(home),'daemonVersion':host['daemonVersion'],
      'enableGlobalPlugins':not config.get('pluginsEnabled',False),'providerAlias':ALIAS,
      'leadProfile':b['roles']['lead']['profileId'],'nativeHarness':'claude',
      'allModelsModesThinkingAndFeaturesPreserved':True,'existingLeadOptIns':targets['existingLeads'],
      'trigger':'only the current /team or 【团队】 question; ordinary messages default to solo; installation replays nothing',
      'permissionApprovals':'none; previous rejected credential/probe actions remain blocked'}
    print(json.dumps(plan,ensure_ascii=False,indent=2))
    if not a.apply:return
    if not config.get('pluginsEnabled',False) and not a.enable_plugins:
        raise ValueError('Explicit user consent is required before enabling unsandboxed plugins')
    if not config.get('pluginsEnabled',False):
        existing_plugins=cli('plugin','ls','--json')
        if any(x.get('id') != PLUGIN for x in existing_plugins):
            raise ValueError('Other plugin installations must be reviewed before enabling the global switch')
    stamp=datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    backup=root/'backups'/('before-direct-entry-'+stamp);backup.mkdir(parents=True,mode=0o700)
    for p in [cp,bp,targets_path]:
        if p.exists():shutil.copy2(p,backup/p.name);(backup/p.name).chmod(0o600)
    source=Path(__file__).resolve().parents[1];dest=root/'plugins'/PLUGIN
    if dest.exists():raise ValueError('Installation already exists; review source changes and use plugin reload')
    shutil.copytree(source,dest,ignore=shutil.ignore_patterns('node_modules','__pycache__','.DS_Store'))
    atomic(cp,c);atomic(bp,b);atomic(targets_path,targets)
    reloaded=cli('reload','--json')
    if reloaded.get('restartRequiredPaths'):raise RuntimeError('Reload requires restart; leave explicit restart decision to the user')
    if 'pluginsEnabled' not in reloaded.get('appliedPaths',[]) and plan['enableGlobalPlugins']:
        raise RuntimeError('Global plugin switch did not report applied; inspect before installing')
    cli('plugin','install',str(dest),'--json')
    catalog=cli('plugin','ls','--json');row=next((p for p in catalog if p.get('id')==PLUGIN),None)
    atomic(root/'direct-entry-activation.json',{'at':stamp,'backup':str(backup),'source':str(dest),'plan':plan,'catalog':row})
    if not row or row.get('status')!='running':raise RuntimeError('Plugin did not reach running; inspect plugin logs')
    print(json.dumps({'installed':PLUGIN,'status':'running','backup':str(backup)},ensure_ascii=False))
if __name__=='__main__':main()
