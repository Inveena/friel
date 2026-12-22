"""Start the packaged service on a private synthetic library. Pipe the launch ticket only to Edge's driver."""
from pathlib import Path
import os,subprocess,sys,shutil,runpy
def exercise(base,home,log):
    r=base.parent
    app=base/'app'
    data=home/'UiCase'
    helper=app/'application/p0-evidence/src/test/compiler/private_directory.py'
    subprocess.run([sys.executable,'-IBS',helper,data],check=True)
    cleanup=runpy.run_path(str(helper.with_name('windows_guard.py')))['remove_scratch']
    try:
        (data/'.community-desktop').write_text('Friel Windows engineering 08')
        job=data/'job'
        work=job/'application'
        shutil.copytree(app/'application',work)
        (work/'p0-evidence/target').mkdir()
        py=job/'python'
        shutil.copytree(app/'python',py)
        (py/'python312._pth').write_text('python312.zip\n.\n../application/p0-evidence/src/test/compiler\n')
        cp=os.pathsep.join(map(str,[app/'classes',app/'kit.jar',work/'toolchain/lib/*']))
        env=dict(os.environ,PATH=str(py)+';'+str(base/'runtime/bin'),TEMP=str(job),TMP=str(job))
        proc=subprocess.Popen([base/'runtime/bin/java.exe','-XX:-UsePerfData','-Dcommunity.session=true','-Djava.awt.headless=true',
            '-Xmx760m','-Xss8m','-Duser.home='+str(home),'-Djava.io.tmpdir='+str(job),'-Dfriel.python='+str(py/'python.exe'),
            '-cp',cp,'org.finos.cdm.author.ui.CommunityDesktop',app/'web'],cwd=work,env=env,stdout=subprocess.PIPE,stdin=subprocess.PIPE,stderr=log)
        try:
            line=proc.stdout.readline().strip()
            if not line.startswith(b'READY http://127.0.0.1:'):raise RuntimeError('No local service')
            edge=dict(os.environ,ProgramFiles='C:/Program Files',**{'ProgramFiles(x86)':'C:/Program Files (x86)'})
            edge.update(APPDATA=str(home/'AppData/Roaming'),ComSpec='C:/Windows/System32/cmd.exe',PATH='C:/Windows/System32;C:/Windows')
            subprocess.run([r/'node.exe',r/'browser.cjs'],input=line[6:],env=edge,cwd=data,stdout=log,stderr=log,timeout=1400,check=True)
        except Exception:
            for name in ['adapter.log','output.log']:
                entries=[f for f in data.rglob(name) if f.is_file() and 0<f.stat().st_size<50000]
                for f in sorted(entries,key=lambda f:f.stat().st_mtime)[-3:]:
                    print(name,f.read_text(errors='replace')[-700:],file=log)
            raise
        finally:
            proc.stdin.close()
            if proc.wait(timeout=40):raise RuntimeError('UI service shutdown failed')
        # Capture diagnostics only from the disposable synthetic library.
        audit=runpy.run_path(str(helper))
        assert not list(data.rglob('hsperfdata_*')), 'Unexpected performance data'
        longest=0
        for item in [data,*data.rglob('*')]:
            try:
                audit['plain'](item)
                audit['verify'](item,item==data)
                longest=max(longest,len(str(item)))
            except Exception:
                print('Permission inspection failed',item.relative_to(data),file=log)
                raise
        print('Longest UI path',longest,file=log)
        subprocess.run([sys.executable,'-IBS',helper,data],check=True,stderr=log)
        print('UI workspace permissions passed after close',file=log)
    finally:cleanup(data)
