"""No downloads. Build an internal Windows x64 app image or rehearse its Java host."""
from pathlib import Path
import argparse, hashlib, json, os, shutil, subprocess, sys, tempfile, zipfile

root=Path(__file__).resolve().parents[1]
def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()

def inventory(base):
    dest=base/'app/contents.sha256'
    with dest.open('x',encoding='utf8',newline='\n') as out:
        for p in sorted(base.rglob('*')):
            if p.is_file() and p!=dest:
                out.write(digest(p)+'  '+p.relative_to(base).as_posix()+'\n')

def copy(src,dst):
    shutil.copytree(src,dst,ignore=shutil.ignore_patterns('build','__pycache__','.DS_Store','.git'))

def run(*cmd,cwd=None,env=None):
    try:
        subprocess.run(cmd,cwd=cwd,env=env,check=True,timeout=600)
    except subprocess.CalledProcessError:
        if 'org.finos.cdm.author.workspace.ManualWorkflow' in cmd:
            for name in ['adapter.log','output.log','result.json','*.log']:
                for log in list(cwd.parent.rglob(name))[-4:]:
                    if log.is_file() and log.stat().st_size<1000000:
                        print(log.name,log.read_text(errors='replace')[-700:],flush=True)
        raise

def bundle_python(app,a):
    if not a.python_zip or not a.sha256 or digest(a.python_zip)!=a.sha256:
        raise ValueError('Require pinned Windows Python archive')
    with zipfile.ZipFile(a.python_zip) as z:
        if any('/' in n or '\\' in n or ':' in n for n in z.namelist()): raise ValueError('Unexpected Python layout')
        z.extractall(app/'python')
    run(app/'python/python.exe','-c','import sys,struct;sys.exit(sys.version_info[:2]!=(3,12) or struct.calcsize("P")!=8)')
    shutil.copy2(app/'python/python.exe',app/'python/python3.exe')

def assemble(t,a):
    lock=root/'function-kit/dependencies.lock.json'
    if digest(lock)!='c8705badc163a4b9f85838958ae9c0a1572943715d70f4df519fddc3a77f3e44':
        raise ValueError('Changed dependency manifest')
    cache=a.offline_cache.resolve(strict=True)
    pins={Path(i['path']).name:i['sha256'] for i in json.loads(lock.read_bytes())}
    if {p.name for p in cache.iterdir()}!=set(pins) or any((cache/n).is_symlink() or digest(cache/n)!=h for n,h in pins.items()):
        raise ValueError('Check dependencies')
    kit=t/'kit'
    copy(root/'function-kit',kit)
    copy(cache,kit/'build/lib')
    run(sys.executable,'-B','build.py','--offline',cwd=kit)
    stage=t/'image'
    app=stage/'app'
    p0=app/'application/p0-evidence'
    copy(cache,app/'application/toolchain/lib')
    for src,dst in [('java','src/main/java'),('profiles','authoring'),('compiler','src/test/compiler')]:
        copy(root/'studio'/src,p0/dst)
    from prepare import prepare
    prepare(p0)
    copy(root/'web',app/'web')
    if os.name=='nt':
        shutil.copy2(root/'windows/session.js',app/'web/session.js')
        for html in (app/'web').glob('*.html'):
            text=html.read_text(encoding='utf8')
            if text.count('<head>')!=1:raise ValueError('Unexpected HTML entry')
            html.write_text(text.replace('<head>','<head><script src="/assets/session.js"></script>'),encoding='utf8')
    shutil.copy2(kit/'build/friel-function-kit-1.0.0.jar',app/'kit.jar')
    copy(root/'values',t/'values')
    files=sorted((t/'values').glob('*.java'))+sorted((p0/'src/main/java').rglob('*.java'))
    (t/'sources').write_text('\n'.join('"'+p.relative_to(t).as_posix()+'"' for p in files))
    run('javac','--release','21','-encoding','UTF-8','-proc:none','-sourcepath','empty','-cp',
        'image/app/application/toolchain/lib/*'+os.pathsep+'image/app/kit.jar','-d',app/'classes','@sources',cwd=t)
    run('javac','--release','21','-d',t/'host',root/'windows/Host.java')
    run('jar','--create','--file',app/'host.jar','--main-class','Host','-C',t/'host','.')
    sys.path.insert(0,str(root/'desktop'))
    from runtime_image import runtime_command
    run(*runtime_command(t/"linked"))
    shutil.copytree(t/"linked",stage/"runtime")
    if os.name=='nt':
        bundle_python(app,a)
    if a.rehearse:
        # Probe staged source independently from the host launch.
        proof=t/'proof'
        cp=os.pathsep.join(map(str,[app/'classes',app/'kit.jar',app/'application/toolchain/lib/*']))
        run('javac','--release','21','-encoding','UTF-8','-proc:none','-cp',cp,'-d',proof,
            root/'tests/ManualWorkflow.java',p0/'src/test/compiler/ExportInvocation.java',
            p0/'src/main/java/org/finos/cdm/author/function/LocalTypes.java')
        if os.name!='nt':
            (app/"python").mkdir()
        inventory(stage)
        env=dict(os.environ,LOCALAPPDATA=str(t))
        def check():
            run('java','-Djpackage.app-path='+str(stage/'Friel.exe'),'-jar',app/'host.jar','--check',env=env)
        check()
        (app/'unexpected').touch()
        try: check()
        except subprocess.CalledProcessError: print('Unexpected file blocked')
        else: raise ValueError('Unexpected file accepted')
        (app/'unexpected').unlink()
        check()
        pending=[]
        for version in ['7','9']:
            home=t/version
            (home/'synthetic').mkdir(parents=True)
            (home/'proof').mkdir()
            work=home/'application'
            copy(app/'application',work)
            (work/'p0-evidence/target').mkdir(parents=True)
            env=dict(os.environ,FRIEL_RUNTIME=str(stage/'runtime'),FRIEL_KIT=str(app/'kit.jar'),PYTHONDONTWRITEBYTECODE='1')
            stages=['author','reopen','boundary']
            if os.name=='nt':
                pending.append((version,work,env))
                stages.remove('boundary')
            for step in stages:
                run('java','-Dfriel.python='+sys.executable,'-cp',str(proof)+os.pathsep+cp,
                    'org.finos.cdm.author.workspace.ManualWorkflow',step,'native-connected/'+version,cwd=work,env=env)
        for version,work,env in pending:
            run(sys.executable,'-B',work/'p0-evidence/src/test/compiler/isolated_proof.py',cwd=work,env=env)
            for step in ('test','boundary'):
                run('java','-Dfriel.python='+sys.executable,'-cp',str(proof)+os.pathsep+cp,
                    'org.finos.cdm.author.workspace.ManualWorkflow',step,'native-connected/'+version,cwd=work,env=env)
        print('Host rehearsal passed. No Windows or Rune claim.')
        return
    if os.name!='nt' or not a.out or a.out.exists():
        raise ValueError('Require Windows, fresh destination and pinned Python archive')
    run('jpackage','--type','app-image','--name','Friel Community','--vendor','Inveena',
        '--input',app,'--runtime-image',stage/'runtime','--main-jar','host.jar','--icon',root/'assets/Friel.ico','--dest',t/'dist')
    image=t/'dist/Friel Community'
    # The pinned Temurin and Python releases contain standalone Microsoft
    # runtime files. Use Windows 11 UCRT and the system-wide VC++ runtime.
    redist = {'msvcp140.dll','vcruntime140.dll','vcruntime140_1.dll','ucrtbase.dll'}
    removed = []
    for folder in (image/'runtime/bin', image/'app/python'):
        for f in folder.glob('*.dll'):
            if f.name.lower() in redist or f.name.lower().startswith('api-ms-win-'):
                removed.append(f)
    if len(removed) != 51:
        raise ValueError('Unexpected runtime inventory. Review upstream changes.')
    for f in removed:
        f.unlink()
    for f in image.rglob('*.dll'):
        if f.name.lower().startswith(('api-ms-', 'ucrtbase', 'vcruntime', 'msvcp', 'concrt', 'vcomp')):
            raise ValueError('Unexpected redistributable '+f.name)
    print('Omitted 51 standalone DLLs before image inventory')
    inventory(image)
    run(image/'Friel Community.exe','--check')
    shutil.copytree(image,a.out)
    run(a.out/'Friel Community.exe','--check')

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--offline-cache',type=Path,required=True)
    parser.add_argument('--out',type=Path)
    parser.add_argument('--python-zip',type=Path)
    parser.add_argument('--sha256')
    parser.add_argument('--rehearse',action='store_true')
    with tempfile.TemporaryDirectory() as d:
        assemble(Path(d).resolve(),parser.parse_args())
