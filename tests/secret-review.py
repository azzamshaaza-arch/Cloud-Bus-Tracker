#!/usr/bin/env python3
"""Heuristic review; prints locations only, never matching secret values."""
import re, subprocess, sys, zipfile
from pathlib import Path
patterns = [rb'AKIA[0-9A-Z]{16}', rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----', rb'gh[pousr]_[A-Za-z0-9]{30,}', rb'(?i)aws_secret_access_key[ \t]*[=:][ \t]*[\'\"]?[A-Za-z0-9/+=]{40}']
issues=[]
files=subprocess.check_output(['git','ls-files','--cached','--others','--exclude-standard','-z']).split(b'\0')
for raw in files:
    if not raw: continue
    p=Path(raw.decode())
    if p.is_file() and (p.name=='.env' or p.name.startswith('.env.') and p.name!='.env.example'): issues.append(str(p)+' (environment file)')
    if p.is_file() and p.suffix not in ['.png','.jpg','.zip'] and any(re.search(pattern,p.read_bytes()) for pattern in patterns): issues.append(str(p)+' (possible credential)')
history=subprocess.check_output(['git','log','-p','--all','--format=commit %h'])
if any(re.search(pattern,history) for pattern in patterns): issues.append('git history (possible credential; review privately)')
archive=Path('backend/lambda.zip')
if archive.exists():
    with zipfile.ZipFile(archive) as z:
        if any(Path(n).name=='.env' or Path(n).name.startswith('.env.') for n in z.namelist()): issues.append('Lambda archive includes an environment file')
else: print('SKIP Lambda archive: run npm run zip first.')
for issue in issues: print('REVIEW '+issue)
print('Heuristic secret scan: '+('FAIL' if issues else 'PASS')+'. Manual history/GitHub/bucket review still required.')
sys.exit(bool(issues))
