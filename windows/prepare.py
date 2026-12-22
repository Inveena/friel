"""Adapt only the disposable Windows staging tree. Refuse unknown source revisions."""
import hashlib, re
from pathlib import Path

def prepare(p0):
    c=p0/'src/test/compiler'
    if not (c/'windows_guard.py').is_file(): raise ValueError('Missing isolation boundary')
    pins={}
    for p in sorted((p0/'authoring').glob('RuneFunctionProfile-v*.json')):
        original=p.read_bytes()
        updated=original.replace(b'friel-macos-arm64/jdk21-sandbox-v1',b'friel-windows-x64/jdk21-standard-trial-v1')
        if original==updated: raise ValueError(p)
        pins[hashlib.sha256(original).hexdigest()]=hashlib.sha256(updated).hexdigest()
        p.write_bytes(updated)
    if len(pins)!=8: raise ValueError('Unexpected profile set')
    for p in [*(p0/'src/main/java').rglob('*.java'),*c.glob('native_*run.py'),*c.glob('*rune_compile.py')]:
        s=p.read_text(encoding='utf8')
        for old,new in pins.items():s=s.replace(old,new)
        s=s.replace('container_guard.py','windows_guard.py')
        if p.suffix=='.java':
            s=s.replace('"python3"', 'System.getProperty("friel.python")')
        p.write_text(s,encoding='utf8',newline='\n')
    def change(file,edits):
        p=c/file
        s=p.read_text(encoding='utf8')
        for a,b in edits:
            if a not in s: raise ValueError((file,a))
            s=s.replace(a,b)
        if file.endswith('.py'): compile(s,file,'exec')
        p.write_text(s,encoding='utf8',newline='\n')
    change('isolated_proof.py',[
        ('Offline Mac','Offline Windows'),('friel-macos-arm64/jdk21-sandbox-v1','friel-windows-x64/jdk21-standard-trial-v1'),
        ("Path(sys.executable).resolve().parents[2]/'runtime'","Path(os.environ['FRIEL_RUNTIME']).resolve(strict=True)"),
        ('container_guard.py','windows_guard.py'),("+':'","+os.pathsep"),
        ('port=port,args=args','trace=bool(port),port=0,args=args'),
        ("with socket.socket() as s:\n                            s.bind(('127.0.0.1',0));port=s.getsockname()[1]","port=1"),
        ("'-Dfriel.trace.port='+str(port),","*(['-Dfriel.trace.shared=Friel'+uuid.uuid4().hex] if port else []),"),
        ('if f.is_symlink() or','if f.is_symlink() or f.is_junction() or')])
    change('windows_guard.py',[
        ("for original, short in [(source, 'c'), (jdk, 'j'), (out, 'o'), (classes, 'b')]:", """locations = [(source, 'c'), (jdk, 'j'), (out, 'o'), (classes, 'b')]
        generated = out.parent/'generated'
        if out != generated and generated.is_dir():
            locations.append((generated, 'g'))
        for original, short in locations:""")])
    change('ExportInvocation.java',[
        ('int port=Integer.getInteger("friel.trace.port",0);','String channel=System.getProperty("friel.trace.shared","");'),
        ('if(port<1024)throw new IllegalStateException("Missing private trace port");','if(!channel.matches("Friel[a-f0-9]{32}")) throw new IllegalStateException("Missing trace channel");'),
        ('com.sun.jdi.SocketListen','com.sun.jdi.SharedMemoryListen'),
        ('params.get("localAddress").setValue("127.0.0.1");','params.get("name").setValue(channel);'),
        ('params.get("port").setValue(Integer.toString(port));',''),
        ('"bin","java"','"bin","java.exe"'),
        ('dt_socket,server=n,suspend=y,address=127.0.0.1:"+port','dt_shmem,server=n,suspend=y,address="+channel')])
    # Windows read-only hardlinks cannot be unlinked safely. Capture a separate
    # file per job, retaining all upstream and post-execution pin checks.
    change('native_values_run.py', [
        ('def capture_library(source,target,expected,root):', """def capture_library(source,target,expected,root):
 if source.is_symlink() or source.is_junction() or not source.is_file():
  raise ValueError('Invalid native library')
 with source.open('rb') as src,target.open('xb') as dest:
  shutil.copyfileobj(src,dest)
 if target.is_symlink() or target.stat().st_nlink!=1 or sha(target)!=expected:
  raise ValueError('Library capture changed')

def unused_posix_library_store(source,target,expected,root):""")])
    # Never trust cached artifacts under Unix-only permission assumptions.
    change('compiled_cache.py',[
        ('str(p.relative_to(root))','p.relative_to(root).as_posix()'),
        ('class CompiledCache:', '''class CompiledCache:
    def __init__(self,root): pass
    def load(self,key): return None
    def publish(self,key,compiled):
        evidence={n:json.loads((compiled/n).read_text()) for n in ['container.json','process.json','cleanup.json']}
        verify_compilation(evidence)
        files={group+'/'+name:h for group in ('boot','generated') for name,h in inventory(compiled/group).items()}
        if not any(n.startswith('boot/') and n.endswith('.class') for n in files):raise ValueError('No compiled classes')
        manifest=dict(schema=SCHEMA,buildKey=key,files=files,compilationEvidence=evidence)
        return compiled,manifest,digest(encoded(manifest))

class UnusedPosixCache:'''),('Unverified Mac','Unverified Windows')])
