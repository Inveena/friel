#!/usr/bin/env python3
"""Supplied rounding only, in the same pinned guarded isolation facility as Rune."""
import json,sys,shutil,hashlib,shlex
from pathlib import Path
from isolated_proof import run_job,IMAGE,sha
repo,root=map(lambda s:Path(s).resolve(),sys.argv[1:])
try:
 request=json.loads((root/'request.json').read_text());lock=request['lock']
 for rel,h in lock['files'].items():
  if sha(repo/rel)!=h:raise ValueError('PIN-001: native module dependency differs')
 if IMAGE!=lock['image']:raise ValueError('PIN-001: runtime differs')
 capture=root/'captured';capture.mkdir();shutil.copyfile(repo/'p0-evidence/src/main/java/org/finos/cdm/author/operation/RoundDown.java',capture/'RoundDown.java')
 execution=root/'execution';execution.mkdir()
 script=dict(kind='RoundDown',values=[request['amount'],request['increment']])
 run_job(capture,script,60,execution)
 for rel,h in lock['files'].items():
  if sha(repo/rel)!=h:raise ValueError('PIN-001: source changed during execution')
 lines=(execution/'result/value.txt').read_text().split('\n');out={'status':lines[0],'code':lines[1],'stage':'execution','present':lines[0]=='COMPLETED','outputType':'number','lock':lock,'compiledHash':sha(execution/'result/RoundDown.class'),'isolation':{'image':IMAGE,'process':json.loads((execution/'process.json').read_text()),'cleanup':json.loads((execution/'cleanup.json').read_text())}}
 if lines[0]=='COMPLETED':out['actual']=lines[2]
 (root/'result.json').write_text(json.dumps(out))
except Exception as e:
 (root/'result.json').write_text(json.dumps({'status':'FAILED','stage':'infrastructure','code':'ISOLATION-001','message':str(e)}))
