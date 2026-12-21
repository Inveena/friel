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
  if set(request)-{'files','namespaces','sourcePins','verification','javaFiles'} or not {'files','namespaces','sourcePins'}<=set(request) or not 0<=len(request['files'])<=201 or not (request['files'] or request.get('javaFiles')):raise ValueError('Invalid bounded compiler request')
  for path,digest in request['sourcePins'].items():
   if path not in {'p0-evidence/src/test/compiler/'+n for n in ['ProvisionalRuneCompile.java','business_rune_compile.py','isolated_proof.py','container_guard.py','ExportInvocation.java']}|{'p0-evidence/src/main/java/org/finos/cdm/author/function/LocalTypes.java'} or sha(repo/path)!=digest:raise ValueError('Export compiler source pin mismatch')
  if len(request['sourcePins'])!=6:raise ValueError('Missing compiler source pins')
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
  for relative,digest in request.get('javaFiles',{}).items():
   if not re.fullmatch(r'java/(FrielProvidedFunctions\.java|ExportInvocation\.java|org/finos/cdm/author/(function/LocalTypes|operation/RoundUp|operation/RoundDown)\.java)',relative):raise ValueError('Invalid supplied Java path')
   source=root/relative
   if source.is_symlink() or sha(source)!=digest or source.stat().st_size>1048576:raise ValueError('Java source pin differs')
   helper={'java/ExportInvocation.java':'p0-evidence/src/test/compiler/ExportInvocation.java','java/org/finos/cdm/author/function/LocalTypes.java':'p0-evidence/src/main/java/org/finos/cdm/author/function/LocalTypes.java'}.get(relative)
   if helper and digest!=request['sourcePins'][helper]:raise ValueError('Candidate helper differs from the pinned compiler helper')
   total+=source.stat().st_size
   if total>4194304:raise ValueError('Complete source exceeds4MiB')
   target=capture/relative;target.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(source,target)
  namespaces=request['namespaces']
  if not 0<=len(namespaces)<=201 or any(not re.fullmatch(r'friel\.generated\.[a-z][a-z0-9]{0,127}\.v[1-9][0-9]*(?:\.[a-z][a-z0-9]{0,127})?',n) for n in namespaces):raise ValueError('Invalid namespaces')
  shutil.copyfile(repo/'p0-evidence/src/test/compiler/ProvisionalRuneCompile.java',capture/'src/ProvisionalRuneCompile.java')
  for rel in ['p0-evidence/src/test/compiler/ExportInvocation.java','p0-evidence/src/main/java/org/finos/cdm/author/function/LocalTypes.java']:
   shutil.copyfile(repo/rel,capture/'src'/Path(rel).name)
  (capture/'verification.json').write_text(json.dumps(request.get('verification',{})))
  if sha(capture/'src/ProvisionalRuneCompile.java')!=request['sourcePins']['p0-evidence/src/test/compiler/ProvisionalRuneCompile.java']:raise ValueError('Captured compiler helper differs')
  (capture/'config.yml').write_text('model:\n  name: Friel provisional Rune export\n  defaultSerialisationFormat: RUNE_JSON\ndependencies:\ngenerators:\n  namespaces:\n'+''.join('  - '+n+'\n' for n in namespaces))
  script=dict(kind='export',libs=[d['path'] for d in profile['dependencies']])
  out=root/'compilation';out.mkdir();run_job(capture,script,120,out)
  log=(out/'output.log').read_text()
  if not completed(out,'export'):raise ValueError('Compiler completion/cleanup not verified')
  for relative,digest in request['files'].items():
   if sha(root/relative)!=digest or sha(capture/relative)!=digest:raise ValueError('Compiled source changed')
  for relative,digest in request.get('javaFiles',{}).items():
   if sha(root/relative)!=digest or sha(capture/relative)!=digest:raise ValueError('Compiled Java source changed')
  for relative,digest in request['sourcePins'].items():
   if sha(repo/relative)!=digest:raise ValueError('Compiler source changed during verification')
  for dep in profile['dependencies']:
   if sha(capture/dep['path'])!=dep['sha256']:raise ValueError('Captured compiler dependency changed')
  if sha(capture/'src/ProvisionalRuneCompile.java')!=request['sourcePins']['p0-evidence/src/test/compiler/ProvisionalRuneCompile.java']:raise ValueError('Captured compiler helper changed')
  result.write_text(json.dumps({'compiled':True,'runeVersion':'10.10.0','image':IMAGE,'sourceHashes':request['files'],'javaSourceHashes':request.get('javaFiles',{}),'compilerSourcePins':request['sourcePins'],'generatedJavaCompiled':True,'containerCleanupVerified':True,'nativeInvocationPerformed':bool(request.get('verification',{}).get('cases')),'comparisons':json.loads((out/'checked/comparisons.json').read_text()),'equivalence':'Exact source compiled; comparisons cover only the explicitly selected recorded examples. Approval remains separate.'}))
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
