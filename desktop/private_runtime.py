"""Copy a private, relocatable CPython and only system-linked standard modules."""
import os,sys,subprocess,shutil
from pathlib import Path
def embed(dest):
    if sys.version_info[:2]!=(3,12):raise RuntimeError('Build with the Python 3.12 framework')
    root=Path(sys.base_prefix).resolve()
    lib=dest/'lib/python3.12'
    lib.mkdir(parents=True)
    exe=dest/'bin/python3'
    exe.parent.mkdir()
    dylib=dest/'lib/libpython3.12.dylib'
    for f,t in [(root/'Python',dylib),(root/'Resources/Python.app/Contents/MacOS/Python',exe)]:
        shutil.copy2(f,t)
        t.chmod(0o755)
    shutil.copyfile(root.parents[3]/'LICENSE',dest/'PYTHON-LICENSE.txt')
    def tool(*cmd):
        return subprocess.check_output(cmd,text=True)
    def links(f):
        return [line.strip().split(' (compatibility')[0] for line in tool('/usr/bin/otool','-L',f).splitlines()[1:]]
    old=next(line for line in links(exe) if line.endswith('/Python'))
    tool('/usr/bin/install_name_tool','-change',old,'@executable_path/../lib/libpython3.12.dylib',exe)
    tool('/usr/bin/install_name_tool','-id','@rpath/libpython3.12.dylib',dylib)
    for t in [exe,dylib]:
        tool('/usr/bin/codesign','--force','--sign','-','--timestamp=none',t)
    std=root/'lib/python3.12'
    for path in std.rglob('*'):
        name=path.relative_to(std)
        if name.parts[0] in ('test','idlelib','venv','ensurepip','site-packages','tkinter','turtledemo','lib2to3') or not path.is_file() or path.is_symlink():continue
        if path.suffix=='.so':
            if not all(s.startswith(('/System/','/usr/lib/')) for s in links(path)):continue
        elif path.suffix!='.py':continue
        (lib/name).parent.mkdir(parents=True,exist_ok=True)
        shutil.copy2(path,lib/name)
    subprocess.run([exe,'-IBS','-c','import hashlib,shutil,tempfile,resource,ctypes,fcntl,subprocess,sys; assert sys.prefix==sys.argv[1];print(sys.version,hashlib.sha256(b"test").hexdigest())',dest],env={'PATH':'/usr/bin:/bin'},check=True)
