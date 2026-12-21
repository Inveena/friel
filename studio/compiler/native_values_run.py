#!/usr/bin/env python3
"""Native-only typed adapter to the existing isolated compiler/guard. No arithmetic evaluator."""
import json,shutil,sys,traceback,os,tempfile,stat,errno
from pathlib import Path
from isolated_proof import run_job,sha,IMAGE
from compiled_cache import CompiledCache,encoded,digest,inventory,copy_compiled
PROFILE='fd422e22403775e35266f350f12cce3b69409163114206c3a51262152873aa3e'

def verify_captured(repo,capture,profile,lock,payload):
 for name,expected in lock['implementationHashes'].items():
  if sha(repo/name)!=expected:raise ValueError('Native source changed after pin: '+name)
 for dep in profile['dependencies']:
  if sha(capture/dep['path'])!=dep['sha256']:raise ValueError('Captured native dependency mismatch: '+dep['path'])
 for rel in ['p0-evidence/src/test/compiler/RuneCompile.java','p0-evidence/src/main/java/org/finos/cdm/author/compiler/GeneratedJavaSourceMap.java','p0-evidence/src/main/java/org/finos/cdm/author/function/ConnectedRuneInvocation.java','p0-evidence/src/main/java/org/finos/cdm/author/function/LocalTypes.java']:
  if sha(capture/'src'/Path(rel).name)!=lock['implementationHashes'][rel]:raise ValueError('Captured native source mismatch: '+rel)
 for name,expected in payload.items():
  if sha(capture/name)!=expected:raise ValueError('Captured native request mismatch: '+name)

def failure_phase(root,stage,failure):
 # Only observed native Rune validation or generated-Java diagnostics are compiler findings.
 # Container lifecycle, resource, pin, transport and cache failures remain infrastructure.
 if stage!='compilation':return 'infrastructure'
 try:
  area=root/'compilation';process=json.loads((area/'process.json').read_text());cleanup=json.loads((area/'cleanup.json').read_text());log=(area/'output.log').read_text()
  if process['exitCode']!=0 and cleanup['removed'] and ('Rosetta validation failed' in log or ('/generated/' in log and 'error:' in log)) and not any(x in log for x in ['OutOfMemoryError','No space left','Killed']):return 'compilation'
 except (OSError,ValueError,KeyError):pass
 return 'infrastructure'

def capture_library(source,target,expected,root):
 # Per-library content store. Never link into the bundle or another workspace.
 # Keep each run self-contained and the sandbox restricted to its capture.
 if root.parent.name!='artifacts' or root.parents[2].name!='native-value-functions':
  shutil.copyfile(source,target);return
 store=root.parents[2].parent/'.verified-runtime'
 store.mkdir(mode=0o700,exist_ok=True)
 if store.is_symlink() or not store.is_dir():raise ValueError('Invalid runtime store')
 entry=store/expected
 if not entry.exists():
  fd,staged=tempfile.mkstemp(dir=store)
  try:
   with os.fdopen(fd,'wb') as f,source.open('rb') as src:shutil.copyfileobj(src,f)
   os.chmod(staged,0o400)
   if sha(Path(staged))!=expected:raise ValueError('Runtime source changed')
   try:os.link(staged,entry)
   except FileExistsError:pass
   except OSError as err:
    if err.errno not in (errno.ENOTSUP,errno.EPERM,errno.EXDEV,errno.EMLINK):raise
    shutil.copyfile(source,target);return
  finally:os.unlink(staged)
 mode=entry.lstat().st_mode
 if not stat.S_ISREG(mode) or mode&0o222 or sha(entry)!=expected:
  raise ValueError('Verified runtime changed. Verification stopped.')
 try:os.link(entry,target,follow_symlinks=False)
 except OSError as err:
  if err.errno not in (errno.ENOTSUP,errno.EPERM,errno.EXDEV,errno.EMLINK):raise
  shutil.copyfile(source,target)
 if target.is_symlink() or sha(target)!=expected:raise ValueError('Library capture changed')

def main():
 phase='infrastructure'
 if len(sys.argv) not in (3,4) or (len(sys.argv)==4 and sys.argv[3]!='--prepare'):raise ValueError('Invalid runner arguments')
 prepare=len(sys.argv)==4
 repo,root=map(lambda x:Path(x).resolve(),sys.argv[1:3]);result=root/'result.json'
 try:
  profile_path=repo/'p0-evidence/authoring/RuneFunctionProfile-v9.json'
  if sha(profile_path)!=PROFILE:raise ValueError('Native profile pin mismatch')
  profile=json.loads(profile_path.read_text());lock=json.loads((root/'lock.json').read_text())
  if lock['profileHash']!=PROFILE or profile['image']!=IMAGE:raise ValueError('Native toolchain pin mismatch')
  for name,expected in lock['implementationHashes'].items():
   if sha(repo/name)!=expected:raise ValueError('Native source pin mismatch: '+name)
  capture=root/'captured';capture.mkdir();(capture/'lib').mkdir();(capture/'src').mkdir()
  source=repo/profile['capture'];deps=[]
  for dep in profile['dependencies']:
   relative=Path(dep['path'])
   if relative.is_absolute() or '..' in relative.parts or relative.parts[0]!='lib':raise ValueError('Invalid native dependency path')
   original=source/relative
   if original.is_symlink() or sha(original)!=dep['sha256']:raise ValueError('Native dependency mismatch: '+str(relative))
   target=capture/relative;capture_library(original,target,dep["sha256"],root);deps.append('/artifacts/'+str(relative))
  cp=':'.join(deps)
  for rel in ['p0-evidence/src/test/compiler/RuneCompile.java','p0-evidence/src/main/java/org/finos/cdm/author/compiler/GeneratedJavaSourceMap.java','p0-evidence/src/main/java/org/finos/cdm/author/function/ConnectedRuneInvocation.java','p0-evidence/src/main/java/org/finos/cdm/author/function/LocalTypes.java']:
   shutil.copyfile(repo/rel,capture/'src'/Path(rel).name)
  request=json.loads((root/'request.json').read_text());namespace=request['entryClass'].split('.functions.')[0]
  import re
  if not re.fullmatch(r'friel\.local\.f_[a-f0-9]{32}\.r_[1-9][0-9]*',namespace):raise ValueError('Invalid native namespace')
  config='model:\n  name: Friel native function\n  defaultSerialisationFormat: RUNE_JSON\ndependencies:\ngenerators:\n  namespaces:\n  - '+namespace+'\n'
  (capture/'native-config.yml').write_text(config)
  payload={name:sha(root/name) for name in ['function.rosetta','request.json']}
  for name in payload:shutil.copyfile(root/name,capture/name)
  payload['native-config.yml']=sha(capture/'native-config.yml')
  verify_captured(repo,capture,profile,lock,payload)
  compile_script=dict(kind='function',libs=[d['path'] for d in profile['dependencies']])
  identity=dict(profile=PROFILE,lock=lock,source=payload['function.rosetta'],config=config,image=IMAGE,script=compile_script)
  key=digest(encoded(identity));cache=CompiledCache(repo/'p0-evidence/target/native-function-cache/v9');cached=cache.load(key)
  compilation=root/'compilation';compilation.mkdir()
  if cached is None:
   phase='compilation';run_job(capture,compile_script,120,compilation);verify_captured(repo,capture,profile,lock,payload);cached=cache.publish(key,compilation);reused=False
  else:
   copy_compiled(cached[0],cached[1],compilation)
   for name,value in cached[1]['compilationEvidence'].items():(compilation/name).write_text(json.dumps(value))
   reused=True
  # Preparation has no test inputs, execution or comparison. A later explicit
  # run must authenticate the exact source, binary inventory and toolchain.
  if prepare:
   if set(request)!={'entryClass'}:raise ValueError('Preparation does not accept values')
   result.write_text(json.dumps(dict(status='PREPARED',sourceHash=payload['function.rosetta'])))
   return
  # A fresh execution container is mandatory, even on a verified compiled cache hit.
  shutil.copytree(compilation/'boot',capture/'compiled')
  expected_boot={name[len('boot/'):]:value for name,value in cached[1]['files'].items() if name.startswith('boot/')}
  if inventory(capture/'compiled')!=expected_boot:raise ValueError('Captured compiled native artifact mismatch')
  verify_captured(repo,capture,profile,lock,payload)
  execution=root/'execution';execution.mkdir()
  script=dict(kind='invoke',libs=[d['path'] for d in profile['dependencies']],**{'class':'org.finos.cdm.author.function.ConnectedRuneInvocation'})
  phase='execution'
  run_job(capture,script,30,execution)
  verify_captured(repo,capture,profile,lock,payload)
  if inventory(capture/'compiled')!=expected_boot:raise ValueError('Executed native artifact changed')
  actual=json.loads((execution/'result/outcome.json').read_text())
  actual.update(buildKey=key,artifactHash=cached[2],compilationReused=reused,dependencyHashes=profile['dependencies'],isolation=dict(image=IMAGE,compilation=json.loads((compilation/'process.json').read_text()),execution=json.loads((execution/'process.json').read_text()),cleanup=json.loads((execution/'cleanup.json').read_text())))
  actual['generatedHashes']=inventory(compilation/'generated');actual['compiledHashes']=inventory(compilation/'boot')
  result.write_text(json.dumps(actual))
 except Exception as e:
  result.write_text(json.dumps(dict(status='FAILED',phase=failure_phase(root,phase,e),code='COMPILE-001' if failure_phase(root,phase,e)=='compilation' else 'ISOLATION-001',message=str(e))))
  traceback.print_exc()
if __name__=='__main__':main()
