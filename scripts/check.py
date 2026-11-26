#!/usr/bin/env python3
"""Render to a fresh temporary home and test without connecting to a daemon."""
import importlib.util,json,os,subprocess,sys,tempfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('installer',ROOT/'scripts/install.py');mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
def run(args,**kwargs):subprocess.run(args,check=True,**kwargs)
def main():
 run([sys.executable,str(ROOT/'scripts/privacy_check.py')]);run([sys.executable,'-m','unittest','discover','-s',str(ROOT/'tests')])
 cli=os.environ.get('PASEO_CLI_ROOT') or mod.discover_cli()
 if not cli:raise SystemExit('Install Paseo CLI 0.11.2 or set PASEO_CLI_ROOT to run runtime tests')
 modules=Path(os.environ.get('DEEPSEEK_NODE_MODULES',ROOT/'node_modules')).resolve()
 if not (modules/'@deepseek-ai/dsh-tools/lib/index.js').exists():raise SystemExit('Run npm install, or set DEEPSEEK_NODE_MODULES to the existing dsh node_modules directory')
 with tempfile.TemporaryDirectory(prefix='emperor-tests-') as temp:
  p=Path(temp);models=p/'models.json';models.write_text(json.dumps({h:'fixture-'+h for h in ['claude','codex','kimi','zcode','deepseek','antigravity']}));home=p/'home'
  run([sys.executable,str(ROOT/'scripts/install.py'),'--models',str(models),'--home',str(home),'--cli-root',cli,'--render-only'])
  schema="import fs from 'node:fs';import {PersistedConfigSchema} from '"+str(Path(cli)/'node_modules/@getpaseo/server/dist/server/server/persisted-config.js')+"';const r=PersistedConfigSchema.safeParse(JSON.parse(fs.readFileSync(process.argv[1],'utf8')));if(!r.success){console.error(JSON.stringify(r.error.issues.map(i=>({path:i.path,message:i.message}))));process.exit(1)}console.log('Rendered config accepted by Paseo schema');"
  run(['node','--input-type=module','-e',schema,str(home/'config.json')])
  (home/'integrations/deepseek-harness/node_modules').symlink_to(modules,target_is_directory=True)
  team=home/'teams/team';tests=sorted(str(f) for f in team.rglob('*.test.mjs'))
  run(['node','--test',*tests])
  run([sys.executable,'-m','unittest','discover','-s',str(team/'plugins/team-direct-entry/server/tests'),'-p','test_*.py'])
  tsx=ROOT/'node_modules/.bin/tsx'
  if tsx.exists():run([str(tsx),'--test',*map(str,(team/'plugins/team-direct-entry/server/tests').glob('*.test.ts'))])
  else:raise SystemExit('Install npm devDependencies to run plugin TypeScript tests')
if __name__=='__main__':main()
