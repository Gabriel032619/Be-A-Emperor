#!/usr/bin/env python3
"""Check public source only; never print matched credential values."""
import re,subprocess,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
DENIED_DIRS={'node_modules','.git','.local','build','__pycache__'}
MOCKS={'sk-1234567890123456','sk-abcdefghijklmnop','sk-abcdefghijk12345'}
def scan():
 errors=[]
 for p in ROOT.rglob('*'):
  if not p.is_file() or set(p.relative_to(ROOT).parts)&DENIED_DIRS:continue
  rel=p.relative_to(ROOT)
  if p.name.endswith('.secrets.json') or p.suffix in ['.sqlite','.jsonl'] or p.name in ['shared-api.json','config.secrets.json','session.key','HEALTH.json']:errors.append((str(rel),'runtime data file'));continue
  try:s=p.read_text()
  except UnicodeError:errors.append((str(rel),'unexpected binary'));continue
  if re.search(r'/Users/[A-Za-z0-9][^\s/]+/|/home/[A-Za-z0-9][^\s/]+/',s):errors.append((str(rel),'personal absolute path'))
  for token in re.findall(r'\b(?:sk-[A-Za-z0-9_-]{14,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})',s):
   if token not in MOCKS:errors.append((str(rel),'possible credential'))
  if re.search(r'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----',s):errors.append((str(rel),'private key'))
 for file,kind in errors:print(file+': '+kind,file=sys.stderr)
 if errors:return 1
 print('Public source check passed: no personal home paths, obvious credentials, runtime records or unexpected binaries.');return 0
if __name__=='__main__':sys.exit(scan())
