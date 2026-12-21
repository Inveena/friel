"""Host-side supervisor. Only a fixed Java command is launched inside the Mac sandbox."""
import json, os, resource, selectors, signal, subprocess, time, sys
from pathlib import Path

# No home or project access. The named capture and runtime are read-only.
POLICY = """
(version 1)
(deny default)
(allow process-exec (literal (param "JAVA")))
(import "dyld-support.sb")
(allow mach-bootstrap syscall* sysctl-read)
(allow file-read-metadata file-test-existence)
(allow file-read* file-map-executable
    (subpath "/usr/lib") (subpath "/System/Library") (subpath "/System/Volumes/Preboot/Cryptexes/OS/usr/lib")
    (subpath (param "JDK")) (subpath (param "CAPTURE"))
    (literal "/dev/urandom") (literal "/dev/random") (literal "/dev/null")
    (literal "/private/etc/localtime") (subpath "/usr/share/zoneinfo") (subpath "/var/db/timezone"))
(allow file-read* file-write* (subpath (param "OUTPUT")) (literal "/dev/null"))
(allow file-read* (subpath (param "CLASSES")) (subpath (param "JOB")))
(allow signal (target self))
"""
# Only the route observer and its Java child can use their single local debug port.
TRACE = """
(allow process-fork)
(allow process-exec (literal (param "SPAWN")))
(allow network-bind network-inbound (local ip "localhost:%d"))
(allow network-outbound (remote ip "localhost:%d"))
"""
def limits():
    resource.setrlimit(resource.RLIMIT_CORE,(0,0))
    resource.setrlimit(resource.RLIMIT_FSIZE,(64<<20,64<<20))
    resource.setrlimit(resource.RLIMIT_CPU,(120,120))
    resource.setrlimit(resource.RLIMIT_NOFILE,(256,256))

def supervise(config):
    capture,root,jdk,out,classes=[Path(config[k]).resolve(strict=True) for k in ('capture','root','jdk','out','classes')]
    port=config['port']
    policy=POLICY+(TRACE%(port,port) if port else '')
    java=jdk/'bin/java'
    cmd=['/usr/bin/sandbox-exec']
    for key,val in dict(JDK=jdk,JOB=out.parent,JAVA=java,CAPTURE=capture,OUTPUT=out,CLASSES=classes,SPAWN=jdk/'lib/jspawnhelper').items():
        cmd+=['-D',key+'='+str(val)]
    cmd+=['-p',policy,str(java),'-XX:+UseSerialGC','-XX:TieredStopAtLevel=1','-XX:ActiveProcessorCount=1','-XX:-UsePerfData','-XX:+DisableAttachMechanism','-Djava.io.tmpdir='+str(out),'-Duser.home='+str(out),'-Djava.awt.headless=true','-Xmx1100m','-Xss8m']+config['args']
    proc=subprocess.Popen(cmd,cwd=out,env={'LANG':'en_US.UTF-8','HOME':str(out),'TMPDIR':str(out),'PATH':str(jdk/'bin')},
        stdout=subprocess.PIPE,stderr=subprocess.STDOUT,stdin=subprocess.DEVNULL,start_new_session=True,preexec_fn=limits)
    try:
        with selectors.DefaultSelector() as sel, (root/'output.log').open('ab') as log:
            sel.register(proc.stdout,selectors.EVENT_READ)
            next_check=0
            while sel.get_map() or proc.poll() is None:
                now=time.monotonic()
                if now>config['end'] or os.getppid()!=config['parent']:raise TimeoutError('Job expired or cancelled')
                if now>=next_check:
                    next_check=now+0.35
                    rows=subprocess.run(['/bin/ps','-o','rss=','-g',str(proc.pid)],capture_output=True,timeout=2,text=True)
                    resident=[int(x) for x in rows.stdout.split()]
                    if sum(resident)>2*1024*1024 or len(resident)>(2 if port else 1):raise RuntimeError('Worker resource budget exceeded')
                    if sum(f.stat().st_size for f in out.rglob('*') if f.is_file() and not f.is_symlink())>256<<20:raise RuntimeError('Worker disk limit')
                for key,_ in sel.select(0.08):
                    chunk=os.read(key.fd,65536)
                    if not chunk:sel.unregister(key.fd);continue
                    if log.tell()+len(chunk)>16<<20:raise RuntimeError('Worker output limit')
                    log.write(chunk)
            return proc.returncode
    finally:
        try:os.killpg(proc.pid,signal.SIGKILL)
        except ProcessLookupError:pass
        proc.wait(timeout=4)
        proc.stdout.close()
        for _ in range(50):
            try:os.killpg(proc.pid,0)
            except ProcessLookupError:break
            time.sleep(.04)
        else:raise RuntimeError('Worker cleanup incomplete')

if __name__=='__main__':
    config=json.load(sys.stdin)
    code=supervise(config)
    Path(config['ack']).write_text(config['id'])
    sys.exit(code)
