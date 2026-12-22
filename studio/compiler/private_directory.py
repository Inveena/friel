"""Create a protected local directory or reject an unsafe existing tree."""
import ctypes as c
from ctypes import wintypes as w
import os
from pathlib import Path
import stat
import sys

k = c.WinDLL('kernel32', use_last_error=True, winmode=0x800)
a = c.WinDLL('advapi32', use_last_error=True, winmode=0x800)
P, D, W, ref = c.c_void_p, w.DWORD, w.LPCWSTR, c.byref

def api(lib,name,ret,*args):
    f=getattr(lib,name)
    f.restype, f.argtypes = ret,args
    return f

def check(ok):
    if not ok: raise c.WinError(c.get_last_error())

free=api(k,'LocalFree',P,P)
def sid_string(sid):
    result=W()
    check(api(a,'ConvertSidToStringSidW',w.BOOL,P,P)(sid,ref(result)))
    try:return result.value
    finally:free(result)

def identity():
    token=P()
    check(api(a,'OpenProcessToken',w.BOOL,P,D,P)(api(k,'GetCurrentProcess',P)(),8,ref(token)))
    try:
        buf=c.create_string_buffer(512)
        size=D()
        check(api(a,'GetTokenInformation',w.BOOL,P,D,P,D,P)(token,1,buf,len(buf),ref(size)))
        return sid_string(P.from_buffer(buf))
    finally:api(k,'CloseHandle',w.BOOL,P)(token)

user=identity()
class Security(c.Structure):
    _fields_=[('size',D),('descriptor',P),('inherit',w.BOOL)]

def create(path):
    descriptor=P()
    sddl=f'O:{user}D:P(A;OICI;FA;;;{user})(A;OICI;FA;;;SY)'
    check(api(a,'ConvertStringSecurityDescriptorToSecurityDescriptorW',w.BOOL,W,D,P,P)(
        sddl,1,ref(descriptor),None))
    try:
        attrs=Security(c.sizeof(Security),descriptor,False)
        check(api(k,'CreateDirectoryW',w.BOOL,W,P)(str(path),ref(attrs)))
    finally:free(descriptor)

def plain(path):
    info=path.lstat()
    if info.st_file_attributes & 0x400 or not (stat.S_ISDIR(info.st_mode) or
            stat.S_ISREG(info.st_mode) and info.st_nlink==1):
        raise ValueError('Linked storage refused')
    return stat.S_ISDIR(info.st_mode)

def verify(path,root=False):
    owner,acl,descriptor=P(),P(),P()
    # The exact same ACL check must cover deep generated-code paths.
    name=str(path)
    if len(name)>=248:
        if len(path.drive)!=2 or not path.is_absolute() or '..' in path.parts:
            raise ValueError('Expected absolute local storage')
        name=chr(92)*2+'?'+chr(92)+name
    err=api(a,'GetNamedSecurityInfoW',D,W,D,D,P,P,P,P,P)(
        name,1,5,ref(owner),None,ref(acl),None,ref(descriptor))
    if err: raise c.WinError(err)
    try:
        control=w.WORD()
        check(api(a,'GetSecurityDescriptorControl',w.BOOL,P,P,P)(descriptor,ref(control),ref(D())))
        if not owner or sid_string(owner)!=user or not acl or (root and not control.value & 0x1000):
            raise ValueError('Unprotected storage')
        count=w.WORD.from_address(acl.value+4).value
        have_user=False
        for i in range(count):
            entry=P()
            check(api(a,'GetAce',w.BOOL,P,D,P)(acl,i,ref(entry)))
            if c.c_ubyte.from_address(entry.value).value!=0:
                raise ValueError('Unrecognised storage permissions')
            who=sid_string(entry.value+8)
            if who not in (user,'S-1-5-18'):
                raise ValueError('Shared storage refused')
            if who==user:have_user=True
        if not have_user: raise ValueError('No private access')
    finally:free(descriptor)

def prepare(path):
    if not path.is_absolute() or len(path.drive)!=2 or '..' in path.parts:
        raise ValueError('Require local storage')
    for parent in reversed(path.parents):
        if not plain(parent):raise ValueError('Invalid parent')
    try: path.lstat()
    except FileNotFoundError: create(path)
    todo=[path]
    while todo:
        item=todo.pop()
        directory=plain(item)
        verify(item,item==path)
        if directory:todo.extend(item.iterdir())
        elif item==path:raise ValueError('Expected folder')

if __name__=='__main__':
    prepare(Path(sys.argv[1]))
