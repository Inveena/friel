"""Rebuild the two manual function engines and Studio services in an empty workspace."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument('--offline-cache', type=Path, required=True, help='Directory of the exact JARs in the published dependency lock')
parser.add_argument('--native', action='store_true', help='Include fictional approval and independent Rune execution using the desktop worker')
parser.add_argument('--profile', choices=['7','9','both'], default='both')
args = parser.parse_args()
os.umask(0o077)

def fail_if(condition, message):
    if condition:
        raise SystemExit(message)

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def run(argv, cwd, timeout=180):
    subprocess.run(argv, cwd=cwd, env=env, check=True, timeout=timeout)

def verified(path, expected):
    fail_if(path.is_symlink() or not path.is_file() or digest(path) != expected, 'Missing or changed input '+path.name)

cache = args.offline_cache.resolve(strict=True)
lock = root/'function-kit/dependencies.lock.json'
verified(lock, 'c8705badc163a4b9f85838958ae9c0a1572943715d70f4df519fddc3a77f3e44')
pins = {Path(v['path']).name:v['sha256'] for v in json.loads(lock.read_bytes())}
fail_if(set(f.name for f in cache.iterdir()) != set(pins), 'Unexpected set of libraries')
for name, h in pins.items():
    verified(cache/name, h)
print('Verified',len(pins),'offline libraries.',flush=True)
for p in root.rglob('*'):
    fail_if(p.is_symlink(), 'Refusing linked source')
with tempfile.TemporaryDirectory(prefix='friel-check-') as folder:
    w = Path(folder).resolve()
    for name in ['home','tmp','classes','proof']:
        (w/name).mkdir()
    env = dict(HOME=str(w/'home'),TMPDIR=str(w/'tmp'),PATH=os.environ['PATH'],LANG='en_US.UTF-8',PYTHONNOUSERSITE='1',PYTHONDONTWRITEBYTECODE='1')
    if args.native:
        sys.path.insert(0,str(root/'desktop'))
        from private_runtime import embed
        embed(w/'python')
        from runtime_image import runtime_command
        run(runtime_command(w/"runtime"),w)
        env['PATH']=str(w/'python/bin')+os.pathsep+env['PATH']
    kit=w/'function-kit'
    shutil.copytree(root/'function-kit',kit,ignore=shutil.ignore_patterns('build','__pycache__','.git'))
    shutil.copytree(cache,kit/'build/lib')
    run([sys.executable,'-B','build.py','--offline'],kit)
    cp=os.pathsep.join([str(kit/'build/lib'/n) for n in pins]+[str(kit/'build/friel-function-kit-1.0.0.jar'),str(w/'classes')])
    compiler=['javac','--release','21','-proc:none','-encoding','UTF-8','-sourcepath',str(w/'empty'),'-cp',cp]
    sources=sorted((root/'values').glob('*.java'))+sorted((root/'studio/java').rglob('*.java'))
    run(compiler+['-d',w/'classes',*sources], w)
    run(compiler+['-d',w/'proof',root/'tests/ManualWorkflow.java'], w)
    run(['node',root/'tests/presentation.cjs',root/'studio/ui'], w)
    print('Compiled',len(sources),'Java sources from this checkout.',flush=True)
    for version in (['7','9'] if args.profile=='both' else [args.profile]):
        home=w/version
        app=home/'application'
        (home/'synthetic').mkdir(parents=True)
        (home/'proof').mkdir()
        (app/'p0-evidence/target').mkdir(parents=True)
        shutil.copytree(root/'studio/java',app/'p0-evidence/src/main/java')
        shutil.copytree(root/'studio/compiler',app/'p0-evidence/src/test/compiler')
        shutil.copytree(root/'studio/profiles',app/'p0-evidence/authoring')
        shutil.copytree(cache,app/'toolchain/lib')
        for stage in (['author','reopen','test','boundary'] if args.native else ['author','reopen','boundary']):
            print('Profile',version,'/',stage,flush=True)
            run(['java','-cp',str(w/'proof')+os.pathsep+cp,'org.finos.cdm.author.workspace.ManualWorkflow',
                 stage,'native-connected/'+version],app,650)
print('PASS offline Studio checks',flush=True)
