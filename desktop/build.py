"""Assemble the local Mac app without consulting another checkout or repository."""
from private_runtime import embed
import re,sys,os,json,hashlib,shutil,subprocess,tempfile,plistlib,argparse
from pathlib import Path
os.umask(0o077)
src=Path(__file__).resolve().parents[1]
deployment='27.2'
target='arm64-apple-macosx'+deployment
parser=argparse.ArgumentParser()
parser.add_argument('--offline-cache',required=True,type=Path)
parser.add_argument('--out',required=True,type=Path)
args=parser.parse_args()
cache=args.offline_cache.resolve(strict=True)
out=args.out.resolve()
if out.exists() or out.suffix!='.app':sys.exit('Use a fresh app path')
def digest(p): return hashlib.sha256(p.read_bytes()).hexdigest()
lock=src/'function-kit/dependencies.lock.json'
if digest(lock)!='c8705badc163a4b9f85838958ae9c0a1572943715d70f4df519fddc3a77f3e44':sys.exit('Wrong dependency manifest')
pins={Path(v['path']).name:v['sha256'] for v in json.loads(lock.read_bytes())}
if set(p.name for p in cache.iterdir())!=set(pins) or len(pins)!=39:sys.exit('Unexpected libraries')
for name,h in pins.items():
    if (cache/name).is_symlink() or digest(cache/name)!=h:sys.exit('Check '+name)
if any(p.is_symlink() for p in src.rglob('*')):sys.exit('Refusing linked source')
def tree(source,target):
    shutil.copytree(source,target,ignore=shutil.ignore_patterns('.DS_Store','__pycache__','.git','build','*.pyc','windows_guard.py'))
def assemble(stage,dest):
    mac=dest/'Contents/MacOS'
    res=dest/'Contents/Resources'
    mac.mkdir(parents=True);res.mkdir()
    shutil.copy2(stage/'FrielCommunity',mac/'FrielCommunity')
    for name in ['classes','runtime','application']:
        tree(stage/name,res/name)
    tree(src/'web',res/'web')
    shutil.copy2(src/'assets/Friel.icns',res/'Friel.icns')
    embed(res/'python')
    shutil.copy2(stage/'function-kit/build/friel-function-kit-1.0.0.jar',res/'kit.jar')
    commands=subprocess.check_output(['/usr/bin/otool','-l',str(mac/'FrielCommunity')],text=True)
    minimums=re.findall(r'(?m)^\s*minos\s+([0-9.]+)',commands)
    arch=subprocess.check_output(['/usr/bin/lipo','-archs',mac/'FrielCommunity'],text=True).strip()
    print('Launcher target',target,'actual architecture',arch,'deployment',minimums,flush=True)
    if arch!='arm64' or minimums!=[deployment]:
        sys.exit('Launcher deployment target mismatch. Expected '+target)
    minimum=minimums[0]
    (dest/'Contents/Info.plist').write_bytes(plistlib.dumps(dict(
        CFBundleName='Friel Community',CFBundleDisplayName='Friel Community',
        CFBundleIdentifier='local.friel.community.beta07',CFBundleExecutable='FrielCommunity',
        CFBundleShortVersionString='1.0.0',CFBundleIconFile='Friel.icns',CFBundleVersion="37",CFBundlePackageType='APPL',
        NSPrincipalClass='NSApplication',NSHighResolutionCapable=True,
        LSMinimumSystemVersion=minimum,LSMultipleInstancesProhibited=True)))
    (res/'inventory.json').write_text(json.dumps({p.relative_to(dest).as_posix():digest(p) for p in sorted(dest.rglob('*')) if p.is_file() and p != mac/"FrielCommunity"},indent=2)+'\n')
    # Local evaluation only. Publisher signing is a separate release job.
    subprocess.run(["/usr/bin/codesign","--force","--sign","-","--timestamp=none",dest],check=True)
    subprocess.run(["/usr/bin/codesign","--verify",dest],check=True)
with tempfile.TemporaryDirectory(prefix='community-build-') as tmp:
    t=Path(tmp)
    env=dict(PATH=os.environ['PATH'],HOME=str(t),LANG='en_US.UTF-8',PYTHONDONTWRITEBYTECODE='1',PYTHONNOUSERSITE='1',TMPDIR=str(t))
    def run(cmd,cwd=t):
        print('Building with',Path(cmd[0]).name,flush=True)
        subprocess.run(cmd,cwd=cwd,check=True,env=env)
    kit=t/'function-kit';app=t/'application';p0=app/'p0-evidence'
    tree(src/'function-kit',kit)
    tree(cache,kit/'build/lib')
    run([sys.executable,'-B','build.py','--offline'],kit)
    tree(cache,app/'toolchain/lib')
    tree(src/'studio/java',p0/'src/main/java')
    tree(src/'studio/profiles',p0/'authoring')
    tree(src/'studio/compiler',p0/'src/test/compiler')
    from embed_rounding import embed_rounding
    embed_rounding(p0)
    shutil.copyfile(src/"function-kit/DEPENDENCIES.csv",p0/"DEPENDENCIES.csv")
    files=sorted((src/'values').glob('*.java'))+sorted((src/'studio/java').rglob('*.java'))
    run(['javac','--release','21','-encoding','UTF-8','-proc:none','-sourcepath',t/'empty','-cp','application/toolchain/lib/*:function-kit/build/friel-function-kit-1.0.0.jar','-d',t/'classes',*files])
    from runtime_image import runtime_command
    run(runtime_command(t/"runtime"))
    run(['swiftc','-target',target,'-O','-module-cache-path',t/'modules',src/'desktop/Launcher.swift','-o',t/'FrielCommunity'])
    assemble(t,t/'Friel Community.app')
    shutil.copytree(t/'Friel Community.app',out)
    print('Built',out)
