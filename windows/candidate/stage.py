"""Construct an isolated Windows test tree. No edits to either pinned checkout."""
import difflib, hashlib, shutil, sys
from pathlib import Path
src, host, out = map(Path, sys.argv[1:])
sha = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
if sha(src/'SOURCE.sha256') != '16e71373cbddfece2002ee5a0c986431789099f2beeda870e4edf3af19f89f1c':
    raise ValueError('Unexpected 1.0 source manifest')
pins = (src/'SOURCE.sha256').read_text().splitlines()
if len(pins) != 245:
    raise ValueError('Missing files')
for line in pins:
    digest, file = line.split('  ', 1)
    if sha(src/file) != digest:
        raise ValueError(file)
shutil.copytree(src, out, ignore=shutil.ignore_patterns('.git'))
for file in ['windows','tests/ManualWorkflow.java','assets/Friel.ico',
             'studio/compiler/private_directory.py','studio/compiler/windows_guard.py']:
    dest = out/file
    dest.parent.mkdir(parents=True,exist_ok=True)
    if dest.exists(): raise ValueError(file)
    (shutil.copytree if (host/file).is_dir() else shutil.copyfile)(host/file,dest)
# Only port the launcher, single-use ticket and authenticated session boundary.
# Keep the tagged draft endpoints, revision validation and all application logic.
ui = Path('studio/java/org/finos/cdm/author/ui/CommunityDesktop.java')
a,b = [(base/ui).read_text(encoding='utf8').splitlines(True) for base in (src,host)]
changes = [op for op in difflib.SequenceMatcher(None,a,b,autojunk=False).get_opcodes() if op[0]!='equal']
print('Session diff',changes)
for _,i,j,k,l in reversed(changes):
    if i < 200: a[i:j] = b[k:l]
(out/ui).write_bytes(''.join(a).encode('utf8'))
print('Session adapter',sha(out/ui))
if sha(out/ui)!='918d3f2662957a6c960f9acb0bb9a87e46d0b07c3679ad2d4260521d667ad6fa': raise ValueError('Unexpected session adapter')
def update(file, edits):
    p = out/'windows'/file
    s = p.read_text(encoding='utf8')
    for key,value in edits:
        if key not in s: raise ValueError(key)
        s=s.replace(key,value)
    p.write_bytes(s.encode('utf8'))
update('build.py',[('    prepare(p0)',"""    sys.path.insert(0,str(root/'desktop'))
    from embed_rounding import embed_rounding
    embed_rounding(p0)
    shutil.copyfile(root/'function-kit/DEPENDENCIES.csv',p0/'DEPENDENCIES.csv')
    prepare(p0)"""),("'--type','app-image'", "'--type','app-image','--app-version','1.0.0'")])
names = [('Friel-Build20-Beta2','Friel-Community-1.0.0'),('Friel Community Beta 2','Friel Community 1.0')]
update('setup.nsi',names+[('0.5.4 - Windows public beta 2 (Build 20)','1.0.0 - Windows x64 (unsigned)'),
    ('0.5.4-Windows-x64-beta2','1.0.0-Windows-x64'),('This beta folder','This application folder')])
update('acceptance.ps1',names+[('windows/beta-files.json','windows/installed-files.json')])
update('SetupGuide.txt',names+[('0.5.4 | Windows public beta 2 | Build 20','1.0.0 | Windows x64 | unsigned'),
    ('this unsigned beta','this unsigned build'),('opening this beta','opening this version')])
update('Notices/Windows.txt',[('Build 20 • Windows x64 public beta 2','1.0.0 • Windows x64'),
    ('69dcbc6ad7520d34020ec128a873d436d91f1d9f','e0ed75df3a9bb728de9aa080ef034cbc077f2b2d'),
    ('Build 20 omits','This package omits')])
for path in ['NOTICE','LICENSE','THIRD_PARTY.md']:
    shutil.copyfile(src/path,out/'windows/Notices'/path)
for html in (out/'web').glob('*.html'):
    if html.read_bytes().count(b'<head>')!=1: raise ValueError(html)
print('245 source files verified. Windows-only adapter staged.')
