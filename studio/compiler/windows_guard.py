"""Experimental Windows 11 x64 supervisor. No desktop-token or socket fallback.

Use only with trusted host-generated launch descriptions, immutable source
snapshots and disposable work trees. Windows acceptance is still required.
"""
import ctypes as c
import json
import math
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import uuid
from contextlib import ExitStack

D, P, Z, W = c.c_uint32, c.c_void_p, c.c_size_t, c.c_wchar_p
ref = c.byref


class Limits(c.Structure):
    _fields_ = [('times', c.c_int64 * 2), ('flags', D), ('minWS', Z), ('maxWS', Z),
                ('active', D), ('affinity', Z), ('priority', D), ('schedule', D),
                ('io', c.c_uint64 * 6), ('processBytes', Z), ('jobBytes', Z),
                ('peakProcess', Z), ('peakJob', Z)]


class Startup(c.Structure):
    _fields_ = [('size', D), ('reserved', P), ('desktop', P), ('title', P),
                ('dimensions', D * 7), ('flags', D), ('show', c.c_uint16),
                ('reservedSize', c.c_uint16), ('reserved2', P), ('stdin', P),
                ('stdout', P), ('stderr', P), ('attributes', P)]


class Process(c.Structure):
    _fields_ = [('process', P), ('thread', P), ('pid', D), ('tid', D)]


class Capabilities(c.Structure):
    _fields_ = [('sid', P), ('capabilities', P), ('count', D), ('reserved', D)]


def check(ok):
    if not ok:
        raise c.WinError(c.get_last_error())
    return ok


def status(hr):
    if hr:
        raise OSError('AppContainer profile operation failed %#x' % (hr & 0xffffffff))


def inspect_tree(root, bounded=False):
    # Never follow a junction, mount point or symbolic link when harvesting.
    todo, size, items = [root], 0, 0
    while todo:
        path = todo.pop()
        info = path.lstat()
        if getattr(info, 'st_file_attributes', 0) & 0x400 or stat.S_ISLNK(info.st_mode):
            raise ValueError('Reparse point in verifier tree')
        if stat.S_ISDIR(info.st_mode):
            for child in path.iterdir():
                items += 1
                if bounded and items > 32000:
                    raise ValueError('Worker file count exceeded')
                todo.append(child)
        elif stat.S_ISREG(info.st_mode) and (not bounded or info.st_nlink == 1):
            size += info.st_size
            if bounded and (info.st_size > 64 << 20 or size > 256 << 20):
                raise ValueError('Worker disk budget exceeded')
        else:
            raise ValueError('Unexpected worker file')


def validate(cfg):
    if cfg.get('port', 0) or not isinstance(cfg.get('trace', False), bool):
        raise ValueError('Socket tracing is forbidden')
    names = [a for a in cfg['args'] if a.startswith('-Dfriel.trace.shared=')]
    if any(a.startswith(('-Dfriel.trace.port=', '-agentlib:', '-javaagent:', '@'))
           or '\0' in a for a in cfg['args']):
        raise ValueError('Unsupported Java argument')
    if names and (len(names) != 1 or not re.fullmatch(r'-Dfriel\.trace\.shared=[a-zA-Z0-9]{16,120}', names[0])):
        raise ValueError('Invalid trace name')
    if bool(names) != cfg.get('trace', False) or (names and 'StandaloneTrace' not in cfg['args']):
        raise ValueError('Trace mode mismatch')
    if not math.isfinite(cfg['end']) or cfg['end'] <= time.monotonic() or cfg['parent'] != os.getppid():
        raise TimeoutError('Job expired or cancelled')


def api(lib, name, result, *types):
    fn = getattr(lib, name)
    fn.restype, fn.argtypes = result, types
    return fn


def attest(kernel, adv, proc, job, sid, stack):
    member = D()
    check(api(kernel, 'IsProcessInJob', D, P, P, P)(proc, job, ref(member)))
    token = P()
    check(api(adv, 'OpenProcessToken', D, P, D, P)(proc, 0x0008 | 0x0002, ref(token)))
    stack.callback(kernel.CloseHandle, token)

    def info(kind):
        buf, used = c.create_string_buffer(4 if kind in (29, 46) else 4096), D()
        check(api(adv, 'GetTokenInformation', D, P, D, P, D, P)(
            token, kind, buf, c.sizeof(buf), ref(used)))
        return buf

    package = info(31)
    actual = P.from_buffer(package).value
    if not (member.value and actual and api(adv, 'EqualSid', D, P, P)(actual, sid)
            and D.from_buffer(info(29)).value
            and not D.from_buffer(info(30)).value):
        raise RuntimeError('Unconfirmed restricted AppContainer or job')


    # Confirm the effective access of this exact suspended worker token.
    # The normal user is granted bit 1 in both DACLs. Only the restricted
    # side changes. A standard AppContainer would get both grants.
    impersonation=P()
    check(api(adv,'DuplicateToken',D,P,D,P)(token,2,ref(impersonation)))
    stack.callback(kernel.CloseHandle,impersonation)
    sidtext=W()
    check(api(adv,'ConvertSidToStringSidW',D,P,P)(sid,ref(sidtext)))
    stack.callback(api(kernel,'LocalFree',P,P),sidtext)
    def grants(principal):
        desc=P()
        policy='O:SYG:SYD:(A;;0x1;;;WD)(A;;0x1;;;'+principal+')'
        check(api(adv,'ConvertStringSecurityDescriptorToSecurityDescriptorW',D,W,D,P,P)(
            policy,1,ref(desc),None))
        stack.callback(kernel.LocalFree,desc)
        mapping=(D*4)(1,2,4,7)
        privileges=c.create_string_buffer(4096)
        length,rights,allowed=D(4096),D(),D()
        check(api(adv,'AccessCheck',D,P,P,D,P,P,P,P,P)(
            desc,impersonation,1,mapping,privileges,ref(length),ref(rights),ref(allowed)))
        return bool(allowed.value),rights.value
    own=grants(sidtext.value)
    broad=grants('S-1-15-2-1')
    if own!=(True,1) or broad!=(True,1):
        raise RuntimeError(f'Unexpected AppContainer permissions {own}, {broad}')


def remove_scratch(path):
    # Windows can retain an image mapping briefly after job termination.
    # Retry only deletion of our private scratch. Never rerun the command.
    for delay in (0, .05, .1, .2, .4, .8, 1):
        if delay: time.sleep(delay)
        try:
            shutil.rmtree(path)
            return
        except PermissionError as err:
            if getattr(err, 'winerror', None) not in (5, 32, 33) or delay == 1:
                raise


def supervise(cfg):
    if sys.platform != 'win32' or c.sizeof(P) != 8 or sys.getwindowsversion().build < 22000:
        raise RuntimeError('Windows 11 x64 guard unavailable')
    import msvcrt
    validate(cfg)
    kernel, adv, user = [c.WinDLL(n, use_last_error=True, winmode=0x800)
                         for n in ('kernel32.dll', 'advapi32.dll', 'userenv.dll')]
    close = api(kernel, 'CloseHandle', D, P)
    root, out, source, classes, jdk = [Path(cfg[k]).resolve(strict=True)
                                      for k in ('root', 'out', 'capture', 'classes', 'jdk')]
    if out.parent.parent != root or Path(cfg['ack']) != root/'guard.done':
        raise ValueError('Invalid disposable destination')
    system = c.create_unicode_buffer(32768)
    if not 0 < api(kernel, 'GetSystemDirectoryW', D, W, D)(system, len(system)) < len(system):
        raise RuntimeError('System path unavailable')
    with ExitStack() as stack:
        parent = check(api(kernel, 'OpenProcess', P, D, D, D)(0x100000, 0, cfg['parent']))
        stack.callback(close, parent)
        wait = api(kernel, 'WaitForSingleObject', D, P, D)

        def remaining():
            left = cfg['end'] - time.monotonic()
            if left <= 0 or wait(parent, 0) != 258:
                raise TimeoutError('Job expired or cancelled')
            return left

        name, sid = 'Friel.' + uuid.uuid4().hex, P()
        status(api(user, 'CreateAppContainerProfile', D, W, W, W, P, D, P)(
            name, name, name, None, 0, ref(sid)))
        delete = api(user, 'DeleteAppContainerProfile', D, W)
        stack.callback(lambda: status(delete(name)))
        stack.callback(api(adv, 'FreeSid', P, P), sid)
        sidtext = W()
        check(api(adv, 'ConvertSidToStringSidW', D, P, P)(sid, ref(sidtext)))
        stack.callback(api(kernel, 'LocalFree', P, P), sidtext)
        import runpy
        private=runpy.run_path(str(Path(__file__).with_name('private_directory.py')))
        base = Path(tempfile.gettempdir()) / ('fw-'+uuid.uuid4().hex[:20])
        private['create'](base)
        stack.callback(remove_scratch, base)
        private['verify'](base,True)
        args = list(cfg['args'])
        for original, short in [(source, 'c'), (jdk, 'j'), (out, 'o'), (classes, 'b')]:
            if original == out and short == 'b':
                continue
            inspect_tree(original, original == out)
            staged = base / short
            shutil.copytree(original, staged, copy_function=shutil.copyfile)
            # Never modify the DACL on the installed runtime or captured evidence.
            rights = '(OI)(CI)M' if short == 'o' else '(OI)(CI)RX'
            cmd = [str(Path(system.value)/'icacls.exe'), str(staged),
                   '/grant:r', '*' + sidtext.value + ':' + rights, '/Q']
            subprocess.run(cmd, check=True, timeout=remaining(), stdin=subprocess.DEVNULL,
                           stdout=subprocess.DEVNULL, creationflags=0x08000000)
            if short == 'o':
                # The low integrity worker must be able to write ONLY here.
                subprocess.run([cmd[0], str(staged), '/setintegritylevel', '(OI)(CI)L', '/Q'],
                               check=True, timeout=remaining(), stdin=subprocess.DEVNULL,
                               stdout=subprocess.DEVNULL, creationflags=0x08000000)
            args = [a.replace(str(original), str(staged)) for a in args]
        work, java = base/'o', base/'j/bin/java.exe'
        # Use the actual per-job AppContainer profile for Windows activation.
        # No other profile, inherited system environment or capability is supplied.
        folder=W()
        status(api(user,'GetAppContainerFolderPath',D,W,P)(sidtext,ref(folder)))
        ole=c.WinDLL('ole32.dll',winmode=0x800)
        stack.callback(api(ole,'CoTaskMemFree',None,P),folder)
        local=Path(folder.value)
        if not local.is_dir() or local.is_symlink() or local.is_junction():
            raise RuntimeError('Unusable worker profile')
        argv = [str(java), '-XX:+UseSerialGC', '-XX:TieredStopAtLevel=1',
                '-XX:ActiveProcessorCount=1', '-XX:-UsePerfData', '-XX:+DisableAttachMechanism',
                '-Djava.io.tmpdir='+str(work), '-Duser.home='+str(work), '-Djava.awt.headless=true',
                '-Xmx1100m', '-Xss8m', '--disable-@files', *args]
        line = c.create_unicode_buffer(subprocess.list2cmdline(argv))
        env = dict(SystemRoot=str(Path(system.value).parent), PATH=str(java.parent),
                   TMP=str(work), TEMP=str(work), USERPROFILE=str(work),
                   LOCALAPPDATA=str(local), APPDATA=str(local), WINDIR=str(Path(system.value).parent),
                   PUBLIC=str(work), ProgramData=str(work))
        block = c.create_unicode_buffer(''.join(k+'='+v+'\0' for k,v in sorted(env.items(), key=lambda x:x[0].upper()))+'\0')
        job = check(api(kernel, 'CreateJobObjectW', P, P, W)(None, None))
        stack.callback(close, job)
        limits = Limits()
        limits.flags = 0x2000 | 0x200 | 8 | 4   # kill on close, job memory, processes, job CPU
        limits.active = 2 if cfg.get('trace') else 1
        limits.jobBytes, limits.times[1] = 2 << 30, 120 * 10000000
        check(api(kernel, 'SetInformationJobObject', D, P, D, P, D)(job, 9, ref(limits), c.sizeof(limits)))
        # Inherit only NUL and an anonymous pipe. Never inherit a host file or Job handle.
        reader, writer = os.pipe()
        stack.callback(os.close, reader)
        null = stack.enter_context(open(os.devnull, 'rb'))
        sink = stack.enter_context(os.fdopen(writer, 'wb'))
        for f in (sink, null):
            os.set_inheritable(f.fileno(), True)
        si, child = Startup(), Process()
        si.size, si.flags = c.sizeof(si), 0x100
        si.stdout = si.stderr = msvcrt.get_osfhandle(writer)
        si.stdin = msvcrt.get_osfhandle(null.fileno())
        attributes = [(0x20009, Capabilities(sid)),
                      (0x2000d, P(job)), (0x20002, (P*2)(si.stdin, si.stdout))]
        init = api(kernel, 'InitializeProcThreadAttributeList', D, P, D, D, P)
        length = Z()
        init(None, len(attributes), 0, ref(length))
        buf = c.create_string_buffer(length.value)
        si.attributes = c.addressof(buf)
        check(init(buf, len(attributes), 0, ref(length)))
        stack.callback(api(kernel, 'DeleteProcThreadAttributeList', None, P), buf)
        update = api(kernel, 'UpdateProcThreadAttribute', D, P, D, Z, P, Z, P, P)
        for attr, value in attributes:
            check(update(buf, 0, attr, ref(value), c.sizeof(value), None, None))
        create = api(kernel, 'CreateProcessW', D, W, W, P, P, D, D, P, W, P, P)
        remaining()
        check(create(str(java), line, None, None, 1, 0x08080404, block, str(work), ref(si), ref(child)))
        stack.callback(close, child.process)
        stack.callback(close, child.thread)
        query = api(kernel, 'QueryInformationJobObject', D, P, D, P, D, P)
        accounting = c.create_string_buffer(96)

        def check_writes():
            # Sample kernel I/O counters, never traverse a live untrusted tree.
            check(query(job, 8, accounting, 96, None))
            if c.c_uint64.from_buffer(accounting, 80).value > 256 << 20:
                raise RuntimeError('Worker write budget exceeded')

        def active():
            check(query(job, 1, accounting, 48, None))
            return D.from_buffer(accounting, 40).value

        try:
            attest(kernel, adv, child.process, job, sid, stack)
            if api(kernel, 'ResumeThread', D, P)(child.thread) != 1:
                raise RuntimeError('Invalid worker suspension')
            peek = api(kernel, 'PeekNamedPipe', D, P, P, D, P, P, P)
            available, rc = D(), D()
            with (root/'output.log').open('ab') as log:
                while True:
                    remaining()
                    check_writes()
                    done = wait(child.process, 0) == 0
                    check(peek(msvcrt.get_osfhandle(reader), None, 0, None, ref(available), None))
                    if available.value:
                        chunk = os.read(reader, min(65536, available.value))
                        if log.tell()+len(chunk) > 16 << 20:
                            raise RuntimeError('Worker output limit')
                        log.write(chunk)
                    elif done:
                        break
                    else:
                        time.sleep(0.02)
            check_writes()
            check(api(kernel, 'GetExitCodeProcess', D, P, P)(child.process, ref(rc)))
            # Kernel job accounting may settle after the last process signals.
            # Retain all limits and never harvest a live process tree.
            for _ in range(25):
                if not active():
                    break
                remaining()
                check_writes()
                time.sleep(.02)
            else:
                raise RuntimeError('Worker left running descendants')
        finally:
            check(api(kernel, 'TerminateJobObject', D, P, D)(job, 1))
            for _ in range(100):
                if not active():
                    break
                time.sleep(.04)
            else:
                raise RuntimeError('Worker cleanup incomplete')
        inspect_tree(work, True)
        if not rc.value:
            # Copy to a fresh destination, so no ACL or alternative data
            # stream created by the worker is retained in host output.
            clean = base/'clean'
            shutil.copytree(work, clean, copy_function=shutil.copyfile)
            out.rename(base/'previous')
            clean.rename(out)
        remaining()
        return int(rc.value != 0)


if __name__ == '__main__':
    config = json.load(sys.stdin)
    code = supervise(config)
    validate(config)
    with Path(config['ack']).open('x', encoding='ascii') as receipt:
        receipt.write(config['id'])
    sys.exit(code)
