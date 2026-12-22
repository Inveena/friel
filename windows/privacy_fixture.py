"""Benign fixtures on disposable workers. No application data or HTTP requests."""
import json, os, shutil, socket, subprocess, sys, tempfile, time, uuid
from pathlib import Path

def probe(base,home,log):
    guard=base/'app/application/p0-evidence/src/test/compiler/windows_guard.py'
    with tempfile.TemporaryDirectory(dir=home/'AppData/Local') as temp:
        root=Path(temp)
        private=root/'library'/'contract.txt'
        shared=root/'shared'
        shared.mkdir()
        private.parent.mkdir()
        private.write_text('fictional')
        subprocess.run(['C:/Windows/System32/icacls.exe',shared,'/grant:r','*S-1-15-2-1:(OI)(CI)RX'],check=True,stdout=log)
        inherited=shared/'library'/'contract.txt'
        inherited.parent.mkdir()
        inherited.write_text('fictional')
        helper=guard.with_name('private_directory.py')
        def prepare(folder,ok):
            p=subprocess.run([sys.executable,'-IBS',helper,folder],capture_output=True)
            if ok: assert p.returncode==0,p.stderr
            else: assert p.returncode!=0 and b'ValueError' in p.stderr,p.stderr
        prepare(inherited.parent,False)
        assert inherited.read_text()=='fictional'
        protected=shared/'protected'
        prepare(protected,True)
        private=protected/'library'/'contract.txt'
        private.parent.mkdir()
        private.write_text('fictional')
        prepare(protected,True)
        deep=protected/('generated-'+'t'*112)/('source-'+'u'*110)
        deep.mkdir(parents=True)
        canary=deep/'existing.txt'
        canary.write_text('fictional')
        subprocess.run(['C:/Windows/System32/icacls.exe',canary,'/grant:r','*S-1-15-2-1:R'],check=True,stdout=log)
        prepare(protected,False)
        assert canary.read_text()=='fictional'
        canary.unlink()
        prepare(protected,True)
        print('Shared tree and shared descendant rejected. Protected tree reopened.',file=log)
        capture=root/'c'
        classes=root/'classes'
        out=root/'job'/'out'
        for d in [capture,classes,out]:d.mkdir(parents=True)
        source=capture/'Probe.java'
        source.write_text('''import java.nio.file.*;
import java.net.*;
public class Probe {
  public static void main(String[] a) throws Exception {
    if(a.length==0){ System.out.println("started");Thread.sleep(60000);return; }
    try {Files.readString(Path.of(a[0]));throw new AssertionError("Private file accessible");}
    catch(AccessDeniedException expected){System.out.println("Private library denied");}
    if(!Files.readString(Path.of(a[1])).equals("fictional"))throw new AssertionError("Invalid fixture");
    System.out.println("Inherited shared library readable");
    for(int i=2;i<4;i++){
      try(var s=new Socket()){
        s.connect(new InetSocketAddress(a[i],i==2?443:Integer.parseInt(a[4])),3000);
        throw new AssertionError("Unexpected connection");
      }catch(SocketException|SocketTimeoutException expected){ System.out.println("Connection denied or timed out "+i); }
    }
  }
}
''')
        cfg=dict(root=root,parent=os.getpid(),ack=root/'guard.done',jdk=base/'runtime',classes=classes,
                 capture=capture,out=out,port=0,trace=False)
        def launch(args,limit=45):
            cfg.update(args=list(map(str,args)),end=time.monotonic()+limit,id=uuid.uuid4().hex)
            return subprocess.run([sys.executable,'-IBS',guard],input=json.dumps(cfg,default=str).encode(),timeout=70,stderr=subprocess.PIPE)
        before=set(Path(tempfile.gettempdir()).glob('fw-*'))
        with socket.socket() as listener:
            listener.bind(('127.0.0.1',0))
            listener.listen()
            remote=socket.gethostbyname('github.com')
            for target in [(remote,443),listener.getsockname()]:
                with socket.create_connection(target,timeout=6): pass
            listener.accept()[0].close()
            result=launch([source,private,inherited,remote,*listener.getsockname()])
            output=root/'output.log'
            print(output.read_text()[-800:],file=log)
            assert result.returncode==0 and cfg['ack'].read_text()==cfg['id'],result.stderr
            listener.settimeout(.2)
            try:listener.accept();raise AssertionError("Unexpected loopback")
            except TimeoutError:pass
        cfg['ack'].unlink()
        output.unlink()
        result=launch([source],12)
        assert result.returncode!=0 and b'TimeoutError' in result.stderr and not cfg['ack'].exists(),result.stderr
        assert not (set(Path(tempfile.gettempdir()).glob('fw-*'))-before)
        print('Timeout refused receipt and scratch cleaned',file=log)
        junction=capture/'redirect'
        import _winapi
        _winapi.CreateJunction(str(private.parent),str(junction))
        assert junction.is_junction()
        try:
            result=launch(['-version'])
            assert result.returncode!=0 and b'Reparse point' in result.stderr and not cfg['ack'].exists(),result.stderr
            print('Junction refused',file=log)
        finally:junction.rmdir()

def service(base,home,log):
    import http.client
    app=base/'app'
    with tempfile.TemporaryDirectory(dir=home/'AppData/Local') as d:
        data=Path(d)
        (data/'.community-desktop').write_text('Friel Windows engineering 08')
        work=data/'job'/'application'
        shutil.copytree(app/'application',work)
        (work/'p0-evidence/target').mkdir()
        cp=os.pathsep.join(map(str,[app/'classes',app/'kit.jar',work/'toolchain/lib/*']))
        proc=subprocess.Popen([base/'runtime/bin/java.exe','-XX:-UsePerfData','-Dcommunity.session=true','-Duser.home='+str(home),
            '-Dfriel.python='+sys.executable,'-cp',cp,'org.finos.cdm.author.ui.CommunityDesktop',app/'web'],
            cwd=work,stdout=subprocess.PIPE,stdin=subprocess.PIPE,stderr=log)
        try:
            line=proc.stdout.readline().decode().strip()
            assert line.startswith('READY http://127.0.0.1:')
            address,ticket=line.split('/launch#')
            port=int(address.split(':')[-1])
            assert len(ticket)==64
            origin='http://127.0.0.1:'+str(port)
            def get(path,status,method="GET",**headers):
                with __import__('contextlib').closing(http.client.HTTPConnection('127.0.0.1',port,timeout=8)) as c:
                    c.request(method,path,headers=headers)
                    res=c.getresponse()
                    assert res.status==status,(path,res.status)
                    assert res.getheader('Cache-Control')=='no-store'
                    assert not res.getheader("Set-Cookie")
                    return res.read().decode()
            assert ticket not in get('/launch',200)
            assert '/assets/session.js' in get('/',200)
            assert 'X-Friel-Session' in get('/assets/session.js',200)
            api='/api/functions'
            get(api,403)
            get(api,403,**{'X-Friel-Session':ticket})
            def claim(value,status,site=origin):
                return get('/launch',status,'POST',**{'Origin':site,'X-Friel-Launch':value})
            claim(ticket,403,'https://example.invalid')
            claim('bad',403)
            key=claim(ticket,200)
            assert len(key)==64 and key!=ticket
            claim(ticket,403)
            get(api,403)
            get(api,403,**{'X-Friel-Session':'wrong'})
            get(api,403,**{'X-Friel-Session':key,'Origin':'https://example.invalid'})
            get(api,200,**{'X-Friel-Session':key})
            print('Direct access, wrong key, replay and wrong origin refused. Valid session passed.',file=log)
        finally:
            proc.stdin.close()
            assert proc.wait(timeout=30)==0
