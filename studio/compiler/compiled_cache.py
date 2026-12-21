"""Host-local immutable compiled artifacts; no request, input or result storage."""
import hashlib,hmac,json,os,shutil,stat,tempfile
from pathlib import Path
from isolated_proof import IMAGE, GUARD, JDK, sha

SCHEMA='friel-compiled-component/1'
def encoded(value):return json.dumps(value,sort_keys=True,separators=(',',':')).encode()
def digest(data):return hashlib.sha256(data).hexdigest()
def private_directory(path):
    path=Path(path)
    if path.is_symlink():raise ValueError('Symlink cache directory')
    path.mkdir(mode=0o700,parents=True,exist_ok=True)
    if not path.is_dir() or path.stat().st_uid!=os.getuid() or stat.S_IMODE(path.stat().st_mode)&0o077:raise ValueError('Unsafe cache directory ownership/permissions')
    return path

def inventory(root):
    result={}
    if root.is_symlink():raise ValueError('Symlink artifact root')
    for p in sorted(root.rglob('*')):
        if p.is_symlink():raise ValueError('Symlink compiled artifact')
        if p.is_file():result[str(p.relative_to(root))]=digest(p.read_bytes())
        elif not p.is_dir():raise ValueError('Unsupported artifact')
    return result

def copy_compiled(entry,manifest,destination):
    # Immutable cache modes must not propagate into the disposable workspace:
    # Java's verified cleanup must be able to remove every run-local directory.
    for name in manifest['files']:
        target=destination/name;target.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(entry/'payload'/name,target)
    actual={group+'/'+name:value for group in ['boot','generated'] for name,value in inventory(destination/group).items()}
    if actual!=manifest['files']:raise ValueError('Copied compiled artifacts differ from authenticated build')

class CompiledCache:
    def __init__(self,root):
        self.root=private_directory(root)
        self.entries=private_directory(self.root/'artifacts');self.refs=private_directory(self.root/'builds')
        key=self.root/'authentication.key'
        if not key.exists() and not key.is_symlink():
            fd,pending=tempfile.mkstemp(prefix='.key-',dir=self.root)
            try:
                with os.fdopen(fd,'wb') as out:out.write(os.urandom(32));out.flush();os.fsync(out.fileno())
                try:os.link(pending,key)
                except FileExistsError:pass
            finally:Path(pending).unlink()
        fd=os.open(key,os.O_RDONLY|os.O_NOFOLLOW)
        with os.fdopen(fd,'rb') as source:
            info=os.fstat(source.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.getuid() or stat.S_IMODE(info.st_mode)!=0o600:raise ValueError('Unsafe cache authentication key')
            self.secret=source.read()
        if len(self.secret)!=32:raise ValueError('Incomplete cache authentication key; retry after initialisation completes')
    def load(self,key):
        if not len(key)==64 or any(c not in '0123456789abcdef' for c in key):raise ValueError('Invalid build key')
        reference=self.refs/key
        if not reference.exists() and not reference.is_symlink():return None
        if reference.is_symlink():raise ValueError('Symlink build reference')
        receipt=json.loads(reference.read_bytes());body=receipt['body']
        if not hmac.compare_digest(receipt['signature'],hmac.new(self.secret,encoded(body),'sha256').hexdigest()):raise ValueError('Compiled cache authentication mismatch')
        address=body['artifactHash']
        if body['buildKey']!=key or len(address)!=64 or any(c not in '0123456789abcdef' for c in address):raise ValueError('Compiled cache key mismatch')
        entry=self.entries/address
        if entry.is_symlink() or (entry/'manifest.json').is_symlink():raise ValueError('Symlink compiled cache entry')
        raw=(entry/'manifest.json').read_bytes()
        if digest(raw)!=address:raise ValueError('Compiled cache manifest mismatch')
        manifest=json.loads(raw)
        if manifest['schema']!=SCHEMA or manifest['buildKey']!=key:raise ValueError('Compiled cache manifest identity mismatch')
        if inventory(entry/'payload')!=manifest['files']:raise ValueError('Compiled cache artifact mismatch')
        verify_compilation(manifest['compilationEvidence'])
        return entry,manifest,address
    def publish(self,key,compiled):
        evidence={n:json.loads((compiled/n).read_text()) for n in ['container.json','process.json','cleanup.json']}
        verify_compilation(evidence)
        stage=Path(tempfile.mkdtemp(prefix='.build-',dir=self.entries))
        try:
            payload=stage/'payload';payload.mkdir()
            for group in ['boot','generated']:shutil.copytree(compiled/group,payload/group)
            files=inventory(payload)
            if not files or not any(n.startswith('boot/') and n.endswith('.class') for n in files):raise ValueError('Empty compiled cache')
            manifest=dict(schema=SCHEMA,buildKey=key,files=files,compilationEvidence=evidence)
            raw=encoded(manifest);address=digest(raw);(stage/'manifest.json').write_bytes(raw)
            for p in stage.rglob('*'):p.chmod(0o555 if p.is_dir() else 0o444)
            stage.chmod(0o555)
            destination=self.entries/address
            # Content address is unique to build evidence; do not overwrite any entry.
            if destination.exists():raise ValueError('Compiled cache address already exists')
            stage.rename(destination)
            body=dict(buildKey=key,artifactHash=address)
            receipt=encoded(dict(body=body,signature=hmac.new(self.secret,encoded(body),'sha256').hexdigest()))
            pending=self.refs/('.'+key+'.'+stage.name)
            with pending.open('xb') as out:out.write(receipt);out.flush();os.fsync(out.fileno())
            pending.chmod(0o444)
            try:os.link(pending,self.refs/key) # exclusive publication; another successful build wins
            except FileExistsError:pass
            finally:pending.unlink()
            return self.load(key)
        finally:
            if stage.exists():
                for p in stage.rglob('*'):
                    if p.is_dir():p.chmod(0o700)
                stage.chmod(0o700);shutil.rmtree(stage)

def verify_compilation(evidence):
    proof=evidence['container.json']
    process=evidence['process.json']
    cleanup=evidence['cleanup.json']
    if (proof['backend']!=IMAGE or proof['guard']!=sha(GUARD) or proof['modules']!=sha(JDK/'lib/modules')
            or proof['recipe']!='function' or len(proof['commands'])!=3 or any(x['trace'] for x in proof['commands'])
            or proof['budgetSeconds']!=120 or process['exitCode']!=0 or not cleanup['removed']
            or not proof['id'] or proof['id']!=process['worker'] or proof['id']!=cleanup['worker']):
        raise ValueError('Unverified Mac compilation evidence')
