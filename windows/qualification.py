"""Synthetic Windows package exercise. Only for ephemeral GitHub Windows runners."""
import ctypes, os, subprocess, sys, shutil, tempfile, traceback
from pathlib import Path
r = Path('C:/FrielQA')
base = r/'Friel Community'
app = base/'app'
home = Path('C:/Users/FrielTest')
def main(log):
    if ctypes.windll.shell32.IsUserAnAdmin() or Path(sys.executable)!=app/'python/python.exe':
        raise ValueError('Require a standard account and the embedded interpreter')
    os.environ.clear()
    os.environ.update(SystemRoot='C:\\Windows',WINDIR='C:\\Windows',USERPROFILE=str(home),
        HOME=str(home),LOCALAPPDATA=str(home/'AppData/Local'),TEMP=str(home/'AppData/Local/Temp'),
        TMP=str(home/'AppData/Local/Temp'),FRIEL_RUNTIME=str(base/'runtime'),FRIEL_KIT=str(app/'kit.jar'),
        PATH=str(app/'python')+';'+str(base/'runtime/bin'))
    def run(*args,cwd=r):
        subprocess.run(args,cwd=cwd,check=True,timeout=600,stdout=log,stderr=log)
    print('Standard account, package-only PATH',file=log)
    run(base/'Friel Community.exe','--check')
    print('Packaged launcher passed',file=log)
    import runpy
    checks=runpy.run_path(str(r/"privacy_fixture.py"))
    checks["service"](base,home,log)
    runpy.run_path(str(r/'browser.py'))['exercise'](base,home,log)
    probe_ok=False
    try:
        checks["probe"](base,home,log)
        probe_ok=True
    except Exception:
        traceback.print_exc(file=log)
        print('Privacy test failed. Continuing independent synthetic checks only.',file=log)
    cleanup=runpy.run_path(str(app/'application/p0-evidence/src/test/compiler/windows_guard.py'))['remove_scratch']
    scratch=home/'PrivateProof'
    protection=app/'application/p0-evidence/src/test/compiler/private_directory.py'
    run(sys.executable,'-IBS',protection,scratch)
    try:
        for version in ['7','9']:
            folder=Path(scratch)/version
            work=folder/'application'
            shutil.copytree(app/'application',work)
            (work/'p0-evidence/target').mkdir()
            (folder/'synthetic').mkdir()
            (folder/'proof').mkdir()
            py=folder/'python'
            shutil.copytree(app/'python',py)
            (py/'python312._pth').write_text('python312.zip\n.\n../application/p0-evidence/src/test/compiler\n')
            os.environ['PATH']=str(py)+';'+str(base/'runtime/bin')
            cp=os.pathsep.join(map(str,[r/'proof',app/'classes',app/'kit.jar',work/'toolchain/lib/*']))
            print('Profile',version,file=log)
            run(py/'python.exe','-B',work/'p0-evidence/src/test/compiler/isolated_proof.py',cwd=work)
            for step in ['author','reopen','test','boundary']:
                run(base/'runtime/bin/java.exe','-Dfriel.python='+str(py/'python.exe'),'-Duser.home='+str(home),
                    '-cp',cp,'org.finos.cdm.author.workspace.ManualWorkflow',step,'native-connected/'+version,cwd=work)
        run(sys.executable,'-IBS',protection,scratch)
        print('Full synthetic workspace still private after Rune execution',file=log)
    finally:cleanup(scratch)
    if not probe_ok:raise AssertionError('Privacy qualification failed')
    print('Package verification passed',file=log)
with (home/'qualification.txt').open('x',encoding='utf8',buffering=1) as log:
    try:main(log)
    except Exception:
        traceback.print_exc(file=log)
        sys.exit(1)
