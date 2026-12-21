#!/usr/bin/env python3
"""Bounded pinned export compilation; never invokes an authored function."""
from pathlib import Path
import sys,json,shutil,re
from isolated_proof import run_job,sha,IMAGE,completed

def main():
 repo,root=map(lambda p:Path(p).resolve(),sys.argv[1:])
 result=root/'result.json'
 try:
  request=json.loads((root/'request.json').read_text())
  if set(request)!={'files','namespaces','sourcePins'} or not 1<=len(request['files'])<=201:raise ValueError('Invalid bounded compiler request')
  for path,digest in request['sourcePins'].items():
   if path not in {'p0-evidence/src/test/compiler/'+n for n in ['ProvisionalRuneCompile.java','provisional_rune_compile.py','isolated_proof.py','container_guard.py']} or sha(repo/path)!=digest:raise ValueError('Export compiler source pin mismatch')
  if len(request['sourcePins'])!=4:raise ValueError('Missing compiler source pins')
  profile_path=repo/'p0-evidence/authoring/RuneFunctionProfile-v5.json'
  if sha(profile_path)!='c4dd7be28618524c3accf362168f6e3bf4f5073d50a5e9a11a94d7d6dca0c074':raise ValueError('Native compiler profile differs')
  profile=json.loads(profile_path.read_text())
  if profile['image']!=IMAGE or profile['runeVersion']!='10.10.0':raise ValueError('Native toolchain differs')
  capture=root/'captured';(capture/'lib').mkdir(parents=True);(capture/'src').mkdir()
  for dep in profile['dependencies']:
   relative=dep['path']
   if not re.fullmatch(r'lib/[A-Za-z0-9_.-]+\.jar',relative):raise ValueError('Invalid dependency path')
   source=repo/profile['capture']/relative
   if source.is_symlink() or sha(source)!=dep['sha256']:raise ValueError('Native dependency differs')
   shutil.copyfile(source,capture/relative)
   if sha(capture/relative)!=dep['sha256']:raise ValueError('Captured native dependency differs')
  total=0
  for relative,digest in request['files'].items():
   if not re.fullmatch(r'rune/(contract\.rosetta|functions/[a-f0-9]{32}/r_[1-9][0-9]*/function\.rosetta)',relative):raise ValueError('Invalid source path')
   source=root/relative
   if source.is_symlink() or sha(source)!=digest or source.stat().st_size>1048576:raise ValueError('Source pin or size differs')
   total+=source.stat().st_size
   if total>4194304:raise ValueError('Complete source exceeds4MiB')
   target=capture/relative;target.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(source,target)
  namespaces=request['namespaces']
  if not 1<=len(namespaces)<=201 or any(not re.fullmatch(r'friel\.(?:(?:local\.f_[a-f0-9]{32}|provisional\.c_[a-f0-9]{32})\.r_[1-9][0-9]*|generated\.[a-z][a-z0-9]{0,127}\.v[1-9][0-9]*(?:\.[a-z][a-z0-9]{0,127})?)',n) for n in namespaces):raise ValueError('Invalid namespaces')
  shutil.copyfile(repo/'p0-evidence/src/test/compiler/ProvisionalRuneCompile.java',capture/'src/ProvisionalRuneCompile.java')
  if sha(capture/'src/ProvisionalRuneCompile.java')!=request['sourcePins']['p0-evidence/src/test/compiler/ProvisionalRuneCompile.java']:raise ValueError('Captured compiler helper differs')
  (capture/'config.yml').write_text('model:\n  name: Friel provisional Rune export\n  defaultSerialisationFormat: RUNE_JSON\ndependencies:\ngenerators:\n  namespaces:\n'+''.join('  - '+n+'\n' for n in namespaces))
  script=dict(kind='compile',libs=[d['path'] for d in profile['dependencies']])
  out=root/'compilation';out.mkdir();run_job(capture,script,120,out)
  log=(out/'output.log').read_text()
  if not completed(out,'compile'):raise ValueError('Compiler completion/cleanup not verified')
  for relative,digest in request['files'].items():
   if sha(root/relative)!=digest or sha(capture/relative)!=digest:raise ValueError('Compiled source changed')
  for relative,digest in request['sourcePins'].items():
   if sha(repo/relative)!=digest:raise ValueError('Compiler source changed during verification')
  for dep in profile['dependencies']:
   if sha(capture/dep['path'])!=dep['sha256']:raise ValueError('Captured compiler dependency changed')
  if sha(capture/'src/ProvisionalRuneCompile.java')!=request['sourcePins']['p0-evidence/src/test/compiler/ProvisionalRuneCompile.java']:raise ValueError('Captured compiler helper changed')
  result.write_text(json.dumps({'compiled':True,'runeVersion':'10.10.0','image':IMAGE,'sourceHashes':request['files'],'compilerSourcePins':request['sourcePins'],'generatedJavaCompiled':True,'containerCleanupVerified':True,'nativeInvocationPerformed':False,'equivalence':'Certified generator shapes only; compilation is not an invocation or contractual approval.'}))
 except Exception as e:
  log=''
  output=root/'compilation/output.log'
  if output.is_file():
   with output.open('rb') as stream:log=stream.read(65536).decode('utf-8',errors='replace')
  diagnostics=[line for line in log.splitlines() if ' ERROR ' in line or 'error:' in line or 'Rosetta validation failed' in line][:16]
  clean=lambda text:text.replace(str(root),'[export]').replace(str(repo),'[repository]').replace('/artifacts/','bundle/').replace('/tmp/generated/','generated/')
  observed=bool(diagnostics)
  cleanup=root/'compilation/cleanup.json'
  removed=json.loads(cleanup.read_text()).get('removed',False) if cleanup.is_file() else False
  result.write_text(json.dumps({'compiled':False,'code':'EXPORT-COMPILE-001' if observed else 'EXPORT-INFRA-001','message':clean(('Rune compiler diagnostics: '+'; '.join(diagnostics)) if observed else ('The isolated compiler infrastructure could not complete: '+str(e)))[:3000],'containerCleanupVerified':removed}))

if __name__=='__main__':main()
