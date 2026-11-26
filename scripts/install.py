#!/usr/bin/env python3
"""Render the public templates. Default is a read-only installation plan."""
import argparse,datetime,json,os,re,shlex,shutil,subprocess,sys
from pathlib import Path
REPO=Path(__file__).resolve().parents[1]
ROLES={
 'lead':('丞相','team-lead-auto','claude'), 'coordinator':('吏部 · 调度','zcode','zcode'),
 'engineer':('工部 · 工程','team-worker-codex','codex'), 'code':('将作监 · 代码','team-worker-kimi','kimi'),
 'research':('格物院 · 研究','team-worker-deepseek','deepseek'), 'ideas':('参谋院 · 献策','team-worker-antigravity','antigravity'),
 'visual':('画院 · 绘图','team-worker-kimi','kimi'), 'brick':('团队 · 砖 Kimi','kimi','kimi'),
 'writer':('翰林院 · 撰文','deepseek','deepseek'), 'sentinel':('东厂 · 哨兵','team-sentinel-deepseek','deepseek'),
 'historian':('史官 · 历史记录','team-historian-deepseek','deepseek'), 'review_codex':('御史 · 甲席','team-review-codex','codex'),
 'review_claude':('御史 · 乙席','team-review-claude','claude'), 'treasury':('户部 · 司库','team-treasury-deepseek','deepseek'), 'resources':('礼部 · 资源','team-resources-deepseek','deepseek')}
PLUGINS=['team-direct-entry','team-dashboard','team-history','team-watchdog','team-treasury','team-review']
def now():return datetime.datetime.now(datetime.timezone.utc).isoformat()
def read(p):return json.loads(Path(p).read_text())
def atomic(p,data):
 p=Path(p);p.parent.mkdir(parents=True,exist_ok=True,mode=0o700);tmp=p.with_name(p.name+'.install.tmp')
 tmp.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n');tmp.chmod(0o600);tmp.replace(p)
def discover_cli():
 exe=shutil.which('paseo')
 if exe:
  for p in Path(exe).resolve().parents:
   if (p/'package.json').exists() and read(p/'package.json').get('name')=='@getpaseo/cli':return str(p)
 return ''
def native_model(h,m):
 return json.dumps(['paseo-deepseek',m],separators=(',',':')) if h=='deepseek' else 'proxy/'+m if h=='kimi' else 'paseo-custom\\'+m if h=='zcode' else m

def generate(home,models,args):
 team=home/'teams/team';cli=Path(args.cli_root).expanduser().resolve()
 tokens={'__PASEO_HOME__':str(home),'__USER_HOME__':str(Path.home()),'__CLI_ROOT__':str(cli),
 '__NODE_BIN__':args.node_bin,'__PYTHON_BIN__':sys.executable,'__PASEO_BIN__':args.paseo_bin,
 '__KIMI_CONFIG__':str(Path(args.kimi_config).expanduser().resolve()),'__KIMI_HOME__':str(Path(args.kimi_config).expanduser().resolve().parent),
 '__ANTIGRAVITY_BIN__':str(Path(args.antigravity_bin).expanduser().resolve()),'__ZCODE_BUILTIN__':str(Path(args.zcode_builtin).expanduser().resolve())}
 for k,v in tokens.items():
  if not v or any(c in v for c in ['\n','\r','"',"'",'\\','`','$']):raise ValueError('Unsupported path for '+k)
 profile=[];bindings={};employees={};names={}
 for role,(name,provider,harness) in ROLES.items():
  p={'id':'team-'+role,'name':name,'provider':provider,'model':native_model(harness,models[harness]),'notes':f'{name}；岗位职责见 {team}/roles/{role}.txt。具体模型由用户在 Paseo 调整；仅在明确团队请求时按需调用。'}
  profile.append(p);bindings[role]={'profileId':p['id'],'name':name,'roleFile':str(team/'roles'/f'{role}.txt'),'provider':provider,'model':p['model']}
  employees[role]={'profileId':p['id'],'launch':{'provider':provider,'model':p['model'],'harness':harness},'connection':{'mode':'account' if harness=='codex' else 'shared'}}
  if role=='resources':employees[role]['contextPolicy']={'mode':'custom','values':{'targetTokens':6000,'warnTokens':10000,'compactTokens':16000,'maxTokens':24000}}
  names[role]={'name':'砖' if role=='brick' else name.split(' · ')[0],'label':name,'profileId':p['id']}
 providers={'team-lead-auto':{'extends':'claude','label':'Claude · 丞相','paseoTools':{'enabled':True}},
 'team-worker-codex':{'extends':'codex','paseoTools':{'enabled':False}},'team-review-codex':{'extends':'codex','paseoTools':{'enabled':False}},
 'team-review-claude':{'extends':'claude','paseoTools':{'enabled':False}},'team-worker-claude':{'extends':'claude','paseoTools':{'enabled':False}},
 'kimi':{'extends':'acp','label':'Kimi Code','command':[args.kimi_bin,'acp'],'models':[{'id':'proxy/'+models['kimi'],'label':models['kimi'],'isDefault':True}]}}
 for name in ['deepseek','zcode']:
  integration='deepseek-harness' if name=='deepseek' else 'zcode-acp'
  providers[name]={'extends':'acp','label':name,'command':[args.node_bin,str(home/'integrations'/integration/'launch.mjs')],'enabled':True}
 providers['zcode']['env']={'ZCODE_BIN':args.zcode_bin,'ZCODE_NODE':args.node_bin,'ZCODE_ACP_RUNTIME':'node','ZCODE_ACP_MODE':'build','ZCODE_SHARED_API_CONFIG':str(home/'shared-api.json')}
 providers['zcode']['additionalModels']=[{'id':native_model('zcode',models['zcode']),'label':models['zcode'],'isDefault':True}]
 for role in ['sentinel','historian','treasury','resources']:
  folder='history' if role=='historian' else role
  providers['team-'+role+'-deepseek']={'extends':'acp','label':ROLES[role][0],'command':[args.node_bin,str(team/folder/'launch.mjs')],'paseoTools':{'enabled':False},'enabled':True}
 for base in ['kimi','deepseek']:
  providers['team-worker-'+base]={**providers[base],'paseoTools':{'enabled':False}}
 providers['team-worker-antigravity']={'extends':'acp','label':'Antigravity · 团队员工','command':[args.node_bin,str(home/'integrations/antigravity/launch.mjs')],'additionalModels':[{'id':models['antigravity'],'label':models['antigravity']}],'paseoTools':{'enabled':False},'enabled':True}
 for provider_id,provider in providers.items():provider.setdefault('label',provider_id)
 configs={
 'role-bindings.json':{'source':'Live Paseo profiles; preserve user model choices.','roles':bindings},'role-names.json':{'roles':names},
 'config.json':{'schemaVersion':1,'revision':1,'updatedAt':now(),'sharedConfigFile':str(home/'shared-api.json'),'employees':employees,'contextDefaults':{'targetTokens':30000,'warnTokens':40000,'compactTokens':60000,'maxTokens':100000}},
 'config.secrets.json':{'keys':{}},'direct-entry-targets.json':{'existingLeads':{}},'skill-bindings.json':{'roles':{},'note':'Install optional role skills explicitly; see docs/SKILLS.md.'},
 'resources/bindings.json':{'bindings':[]},'resources/private/resources.secrets.json':{'schemaVersion':1,'runs':{}},'history/bindings.json':{'bindings':[]},'sentinel/bindings.json':{'bindings':[]},'treasury/bindings.json':{'bindings':[]},
 'services/config.json':{'schemaVersion':1,'installedAt':now(),'runs':[],'autoEnrollNewRuns':True},
 'watchdog/config.json':{'schemaVersion':1,'installedAt':now(),'runs':[],'autoEnrollNewRuns':True,'limits':{'idleMs':300000,'cooldownMs':900000,'maxAlertsPerEpisode':2,'maxAlertsPerHour':3}},
 'treasury/config.json':{'installedAt':now(),'runs':[],'autoEnrollNewRuns':True,'thresholdCny':50,'intervalMs':120000},
 'treasury/settings.json':{'thresholdCny':50,'enabled':True,'revision':1,'updatedAt':now(),'intervalMs':120000},
 'dashboard/settings.json':{'port':43127},'dashboard/view-bindings.json':{'schemaVersion':1,'bindings':[],'discoverAfter':now()}}
 return tokens,profile,providers,configs

def install(args):
 home=Path(args.home).expanduser().resolve();team=home/'teams/team';models=read(args.models)
 for h in {x[2] for x in ROLES.values()}:
  if not isinstance(models.get(h),str) or not models[h].strip() or 'YOUR_' in models[h] or re.search(r'[\r\n\x00]',models[h]):raise ValueError('Fill a real available model ID for '+h)
 if not args.cli_root:raise ValueError('Cannot locate Paseo CLI. Pass --cli-root (directory containing @getpaseo/cli/package.json).')
 tokens,profiles,providers,configs=generate(home,models,args)
 print(json.dumps({'target':str(home),'mode':'apply' if args.apply else 'render-only' if args.render_only else 'plan','profiles':len(profiles),'plugins':PLUGINS,'startsAgents':False,'changesLiveDaemon':False},ensure_ascii=False,indent=2))
 if not(args.apply or args.render_only):return
 # A fresh target is intentional: in-place upgrades must not overwrite live prompts or registries.
 if team.exists():raise ValueError('Target team directory already exists. Render to a fresh home, review the diff, and migrate deliberately; no live state was overwritten.')
 if args.render_only and (home/'config.json').exists():raise ValueError('render-only requires a fresh target home')
 old=read(home/'config.json') if (home/'config.json').exists() else {'version':1,'daemon':{},'agents':{'providers':{}}}
 merged=json.loads(json.dumps(old));existing=merged.setdefault('agents',{}).setdefault('providers',{})
 conflict=set(existing)&set(providers)
 allowed={'kimi','zcode','deepseek'} if args.reuse_existing_providers else set()
 if conflict-allowed:raise ValueError('Existing provider IDs would be overwritten: '+','.join(sorted(conflict-allowed)))
 for key,p in providers.items():
  if key not in existing:existing[key]=p
 # Worker aliases inherit the operator's existing base transport when explicitly reused.
 for base in ['kimi','deepseek']:
  if base in conflict:existing['team-worker-'+base]={**existing[base],'paseoTools':{'enabled':False}}
 old_profiles=merged.setdefault('daemon',{}).get('agentProfiles',[])
 if {p['id'] for p in profiles}&{p['id'] for p in old_profiles}:raise ValueError('Existing team profile IDs require manual migration')
 merged['daemon']['agentProfiles']=old_profiles+profiles
 merged['daemon'].setdefault('mcp',{}).update({'enabled':True,'injectIntoAgents':True})
 if args.enable_plugins:merged['pluginsEnabled']=True
 if args.apply and not merged.get('pluginsEnabled'):raise ValueError('Enable plugins in Paseo first, or explicitly pass --enable-plugins after reviewing its trust model')
 if args.apply:
  version=subprocess.check_output([args.paseo_bin,'--version'],text=True).strip()
  if not re.search(r'\b0\.11\.\d+\b',version):raise ValueError('This release requires Paseo 0.11.x; found '+version)
  check="import fs from 'node:fs';import {PersistedConfigSchema} from '"+str(Path(args.cli_root)/'node_modules/@getpaseo/server/dist/server/server/persisted-config.js')+"';const r=PersistedConfigSchema.safeParse(JSON.parse(fs.readFileSync(0,'utf8')));if(!r.success){console.error(JSON.stringify(r.error.issues.map(i=>({path:i.path,message:i.message}))));process.exit(1)}"
  subprocess.run([args.node_bin,'--input-type=module','-e',check],input=json.dumps(merged),text=True,check=True)
 # Never download or execute dependencies, load plugins, or start a model here.
 for p in (REPO/'runtime').rglob('*'):
  if not p.is_file():continue
  rel=p.relative_to(REPO/'runtime');out=(home/'teams'/rel if rel.parts[0]=='team' else home/rel)
  text=p.read_text()
  for key,value in tokens.items():text=text.replace(key,value)
  if re.search(r'__[A-Z_]+__',text):raise ValueError('Unresolved template token in '+str(rel))
  out.parent.mkdir(parents=True,exist_ok=True,mode=0o700);out.write_text(text);out.chmod(0o600)
 for rel,data in configs.items():atomic(team/rel,data)
 for rel in ['runs','history/archives','history/reports','review/jobs','review/rosters','sentinel/snapshots']:(team/rel).mkdir(parents=True,exist_ok=True,mode=0o700)
 if not (home/'shared-api.json').exists():atomic(home/'shared-api.json',{'apiBaseUrl':args.api_url,'baseUrl':args.api_url.removesuffix('/v1'),'apiKey':os.environ.get('BE_SHARED_API_KEY',''),'quotaManagerUrl':None,'models':{h:[m] for h,m in models.items()}})
 if (home/'config.json').exists():
  backup=home/'backups'/('be-a-emperor-'+datetime.datetime.now().strftime('%Y%m%d-%H%M%S')+'.json');atomic(backup,old)
 atomic(home/'config.json',merged)
 atomic(home/'be-a-emperor-installation.json',{'at':now(),'profiles':[p['id'] for p in profiles],'providers':[k for k in providers if k not in conflict],'plugins':PLUGINS,'templateVersion':1})
 binary=home/'bin/paseo-team';binary.parent.mkdir(parents=True,exist_ok=True);binary.write_text('#!/bin/sh\nexec '+shlex.quote(sys.executable)+' '+shlex.quote(str(team/'team.py'))+' "$@"\n');binary.chmod(0o700)
 print('Rendered successfully. Configure credentials and native harnesses; follow docs/INSTALL.md before loading plugins.')

def parser():
 p=argparse.ArgumentParser(description=__doc__)
 p.add_argument('--home',default=str(Path.home()/'.paseo'));p.add_argument('--models',required=True)
 mode=p.add_mutually_exclusive_group();mode.add_argument('--apply',action='store_true');mode.add_argument('--render-only',action='store_true')
 p.add_argument('--enable-plugins',action='store_true');p.add_argument('--reuse-existing-providers',action='store_true')
 p.add_argument('--cli-root',default=discover_cli());p.add_argument('--node-bin',default=shutil.which('node') or 'node');p.add_argument('--paseo-bin',default=shutil.which('paseo') or 'paseo');p.add_argument('--kimi-bin',default=shutil.which('kimi') or str(Path.home()/'.kimi-code/bin/kimi'))
 p.add_argument('--kimi-config',default=str(Path.home()/'.kimi-code/config.toml'));p.add_argument('--antigravity-bin',default=shutil.which('antigravity') or str(Path.home()/'.local/bin/antigravity'))
 p.add_argument('--zcode-bin',default='/Applications/ZCode.app/Contents/Resources/glm/zcode.cjs');p.add_argument('--zcode-builtin',default='/Applications/ZCode.app/Contents/Resources/config/provider/zcode-builtin.json')
 p.add_argument('--api-url',default='https://gateway.example.invalid/v1');return p
if __name__=='__main__':
 try:install(parser().parse_args())
 except (ValueError,OSError,subprocess.SubprocessError) as e:print('Installation stopped: '+str(e),file=sys.stderr);sys.exit(1)
