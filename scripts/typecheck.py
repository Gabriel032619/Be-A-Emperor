#!/usr/bin/env python3
import subprocess
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];tsc=ROOT/'node_modules/.bin/tsc'
for plugin in sorted((ROOT/'runtime/team/plugins').iterdir()):
 if not (plugin/'tsconfig.json').exists():continue
 print('Typechecking '+plugin.name,flush=True)
 subprocess.run([str(tsc),'--project',str(plugin/'tsconfig.json'),'--noEmit'],check=True)
