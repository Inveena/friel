"""Offline Mac execution boundary. No shell, registry, system Java or run-time package lookup."""
import hashlib, json, os, re, shutil, socket, subprocess, sys, tempfile, time, uuid
from pathlib import Path
IMAGE='friel-macos-arm64/jdk21-sandbox-v1'
JDK=Path(sys.executable).resolve().parents[2]/'runtime'
GUARD=Path(__file__).with_name('container_guard.py')
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()

def run_job(capture,job,budget,destination):
    started=time.monotonic()
    capture,destination=capture.resolve(),destination.resolve()
    ident=uuid.uuid4().hex
    proof={'id':ident,'backend':IMAGE,'guard':sha(GUARD),'modules':sha(JDK/'lib/modules'),
           'recipe':job['kind'],'budgetSeconds':budget,'commands':[]}
    (destination/'guard-config.json').write_text(json.dumps({'id':ident,'backend':IMAGE}))
    ack=destination/'guard.done'
    code=1
    with tempfile.TemporaryDirectory(prefix='job-',dir=destination) as tmp:
        root=Path(tmp)
        empty=root/'empty';empty.mkdir()
        cp=os.pathsep.join(str(capture/p) for p in job.get('libs',[]))
        def launch(args,out,classes=empty,port=0):
            out.mkdir(exist_ok=True)
            if ack.exists():ack.unlink()
            cfg=dict(id=ident,parent=os.getpid(),capture=capture,root=destination,jdk=JDK,out=out,classes=classes,
                     end=started+budget,port=port,args=args,ack=ack)
            proof['commands'].append({'trace':bool(port),'argsHash':hashlib.sha256(json.dumps(args).encode()).hexdigest()})
            result=subprocess.run([sys.executable,'-IBS',GUARD],input=json.dumps(cfg,default=str).encode())
            if not ack.exists() or ack.read_text()!=ident:raise RuntimeError('Verifier did not confirm shutdown')
            if result.returncode:raise RuntimeError('Verifier stopped '+str(result.returncode)+' during '+job['kind'])
        def compile_java(files,target,extra=None):
            if not files:raise ValueError('No Java source to compile')
            launch(['-m','jdk.compiler/com.sun.tools.javac.Main','-proc:none','-encoding','UTF-8','-cp',
                    (str(extra)+':' if extra else '')+cp,'-d',str(target),*map(str,files)],target,extra or empty)
        def collect(src,name):
            if not src.is_dir() or src.is_symlink():raise ValueError('Missing checked output')
            total=0
            for f in src.rglob('*'):
                if f.is_symlink() or not (f.is_file() or f.is_dir()):raise ValueError('Unsafe worker result')
                if f.is_file():
                    total+=f.stat().st_size
                    if total>64<<20 or f.stat().st_nlink!=1:raise ValueError('Unexpected worker output')
            shutil.copytree(src,destination/name)
        kind=job['kind']
        try:
            boot=root/'boot';generated=root/'generated';answer=root/'result'
            if kind=='invoke':
                cls=job['class']
                if not re.fullmatch(r'org\.finos\.cdm\.author\.function\.[A-Za-z]+RuneInvocation',cls):raise ValueError('Invalid invocation')
                launch(['-cp',str(capture/'compiled')+':'+cp,cls,str(capture/'request.json'),str(answer/'outcome.json')],answer)
                collect(answer,'result')
            elif kind in ('RoundUp','RoundDown'):
                compile_java([capture/(kind+'.java')],boot)
                target='org/finos/cdm/author/operation/'+kind
                launch(['-cp',str(boot),target.replace('/','.'),*job['values'],str(answer/'value.txt')],answer,boot)
                shutil.copyfile(boot/(target+'.class'),answer/(kind+'.class'))
                collect(answer,'result')
            elif kind in ('function','export','compile'):
                compile_java(sorted((capture/'src').glob('*.java')),boot)
                local=str(boot)+':'+cp
                single=kind=='function'
                if single or (capture/'rune').is_dir():
                    launch(['-cp',local,'RuneCompile' if single else 'ProvisionalRuneCompile',
                      str(capture/('function.rosetta' if single else 'rune')),str(generated),
                      str(capture/('native-config.yml' if single else 'config.yml'))],generated,boot)
                sources=sorted(generated.rglob('*.java'))+[p for p in sorted((capture/'java').rglob('*.java')) if p.name not in ['LocalTypes.java','ExportInvocation.java']]
                if sources or single:compile_java(sources,boot,boot)
                if single:
                    collect(boot,'boot');collect(generated,'generated')
                if kind=='export':
                    # Read-only classes and generated sources for the route observer.
                    trace=root/'trace';trace.mkdir();boot.rename(trace/'boot')
                    if generated.exists():generated.rename(trace/'generated')
                    request=capture/'verification.json'
                    port=0
                    if 'executionSites' in json.loads(request.read_bytes()):
                        with socket.socket() as s:
                            s.bind(('127.0.0.1',0));port=s.getsockname()[1]
                    launch(['--add-modules','jdk.jdi','-Dfriel.trace.port='+str(port),'-Dfriel.generated='+str(trace/'generated'),
                            '-cp',str(trace/'boot')+':'+cp,'StandaloneTrace',str(request),str(answer/'comparisons.json')],answer,trace,port)
                    collect(answer,'checked')
            elif kind=='probe':launch(['-version'],answer)
            else:raise ValueError('Unknown verification task')
            code=0
        finally:
            removed=ack.exists() and ack.read_text()==ident
            (destination/'container.json').write_text(json.dumps(proof))
            (destination/'process.json').write_text(json.dumps(dict(exitCode=code,elapsedSeconds=time.monotonic()-started,budgetSeconds=budget,worker=ident)))
            (destination/'cleanup.json').write_text(json.dumps(dict(removed=removed,worker=ident)))

if __name__=='__main__':
    with tempfile.TemporaryDirectory() as work:
        folder=Path(work);capture=folder/'captured';capture.mkdir()
        try:run_job(capture,dict(kind='probe'),8,folder)
        finally:
            if (folder/'output.log').exists():print((folder/'output.log').read_text()[:1000])

def completed(out,kind):
    receipt=json.loads((out/'container.json').read_bytes())
    result=json.loads((out/'process.json').read_bytes())
    cleanup=json.loads((out/'cleanup.json').read_bytes())
    return (receipt['recipe']==kind and receipt['backend']==IMAGE and receipt['guard']==sha(GUARD)
        and receipt['modules']==sha(JDK/'lib/modules') and len(receipt['commands'])>=2
        and result['exitCode']==0 and cleanup['removed'] and cleanup['worker']==receipt['id']==result['worker']
        and (kind!='export' or (out/'checked/comparisons.json').is_file()))
