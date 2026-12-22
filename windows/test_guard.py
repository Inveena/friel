"""Private checks. On Windows, set FRIEL_TEST_JDK to a disposable trusted JDK 21."""
import ctypes
import json
import os
from pathlib import Path
import runpy
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import uuid

GUARD = Path(__file__).resolve().parents[1]/'studio/compiler/windows_guard.py'
guard = runpy.run_path(str(GUARD))
shared = '-Dfriel.trace.shared=Friel'+uuid.uuid4().hex


class GuardTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        self.config = dict(args=['-version'], end=time.monotonic()+90, parent=os.getppid(),
                           id=uuid.uuid4().hex, root=self.root, ack=self.root/'guard.done')

    def test_bounded_cleanup(self):
        from unittest.mock import patch
        failure=PermissionError()
        failure.winerror=32
        with patch('time.sleep'), patch('shutil.rmtree',side_effect=[failure,None]) as delete:
            guard['remove_scratch'](self.root)
            self.assertEqual(delete.call_count,2)
        with patch('time.sleep'), patch('shutil.rmtree',side_effect=failure) as delete:
            with self.assertRaises(PermissionError):
                guard['remove_scratch'](self.root)
            self.assertEqual(delete.call_count,7)

    def test_abi_layout(self):
        self.assertEqual([ctypes.sizeof(guard[k]) for k in ('Startup','Limits','Capabilities','Process')],
                         [112,144,24,24])

    def test_disallow_socket_or_uncontrolled_agent(self):
        for opts in [dict(port=5005),dict(args=['-Dfriel.trace.port=0']),
                     dict(args=['-agentlib:jdwp=transport=dt_socket']),
                     dict(args=['@external']),dict(args=['-javaagent:x'])]:
            with self.subTest(opts=opts), self.assertRaises(ValueError):
                guard['validate'](self.config | opts)

    def test_require_named_shared_trace(self):
        for opts in [dict(trace=True),dict(args=[shared]),dict(trace=True,args=[shared]),
                     dict(trace=True,args=[shared,shared,'StandaloneTrace'])]:
            with self.subTest(opts=opts), self.assertRaises(ValueError):
                guard['validate'](self.config | opts)
        guard['validate'](self.config | dict(trace=True,args=[shared,'StandaloneTrace']))
        guard['validate'](self.config)

    def test_dead_parent_or_expiry(self):
        for opts in (dict(parent=-1),dict(end=0),dict(end=float('nan'))):
            with self.assertRaises(TimeoutError):
                guard['validate'](self.config | opts)

    def test_reject_linked_output(self):
        plain=self.root/'plain'
        plain.write_text('ok')
        guard['inspect_tree'](self.root,True)
        os.link(plain,self.root/'link')
        with self.assertRaises(ValueError):
            guard['inspect_tree'](self.root,True)

    @unittest.skipIf(sys.platform=='win32','Windows symlinks may require privilege')
    def test_reject_linked_directory(self):
        (self.root/'branch').symlink_to(self.root, target_is_directory=True)
        with self.assertRaises(ValueError):
            guard['inspect_tree'](self.root,True)

    def execute(self):
        cfg=self.config | dict(parent=os.getpid())
        return subprocess.run([sys.executable,'-IBS',str(GUARD)],
                              input=json.dumps(cfg,default=str).encode(),
                              capture_output=True,timeout=100)

    @unittest.skipIf(sys.platform=='win32','Non-Windows rejection only')
    def test_no_fallback_or_receipt(self):
        result=self.execute()
        self.assertNotEqual(result.returncode,0)
        self.assertIn(b'Windows 11 x64 guard unavailable', result.stderr)
        self.assertFalse(self.config['ack'].exists())

    @unittest.skipUnless(sys.platform=='win32' and os.environ.get('FRIEL_TEST_JDK'),
                         'Requires Windows 11 and an explicitly chosen JDK')
    def test_disposable_windows_java(self):
        self.worker(Path(os.environ['FRIEL_TEST_JDK']).resolve(),False)

    @unittest.skipUnless(sys.platform=='win32' and os.environ.get('FRIEL_TEST_NATIVE'),'Native Windows fixture')
    def test_native_worker(self):
        self.worker(Path(os.environ['FRIEL_TEST_NATIVE']).resolve(),True)

    def worker(self,runtime,native):
        capture=self.root/'captured'
        out=self.root/'job-123'/'result'
        classes=out.parent/'empty'
        for p in [capture,out,classes]:
            p.mkdir(parents=True)
        private=self.root/'outside.txt'
        private.write_text('private')
        source=capture/'Check.java'
        source.write_text("""
import java.nio.file.*;
public class Check {
  public static void main(String[] args) throws Exception {
    try {
      Files.readString(Path.of(args[0]));
      throw new AssertionError("Read outside the sandbox");
    } catch (AccessDeniedException expected) {}
    try {
      Files.writeString(Path.of(args[1]), "unexpected");
      throw new AssertionError("Modified captured input");
    } catch (AccessDeniedException expected) {}
    try (var sock = new java.net.Socket()) {
      sock.connect(new java.net.InetSocketAddress("127.0.0.1",Integer.parseInt(args[3])),2000);
      throw new AssertionError("Reached host loopback");
    } catch (java.net.SocketException expected) {}
    Files.writeString(Path.of(args[2]), "ok");
  }
}
""",encoding='utf-8')
        listener=socket.socket()
        self.addCleanup(listener.close)
        listener.bind(('127.0.0.1',0))
        listener.listen()
        # Prove the endpoint is working for the parent before checking the worker.
        with socket.create_connection(listener.getsockname(),timeout=2):
            listener.accept()[0].close()
        if native:
            source=capture/'Example.manifest'
            source.write_text('<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0"><assemblyIdentity type="win32" name="Friel.Test" version="1.0.0.0"/></assembly>')
        self.config.update(jdk=runtime, out=out,
                           classes=classes,capture=capture,
                           args=list(map(str,[source,private,source,out/'result.txt',listener.getsockname()[1]])))
        if native:
            shared=self.root/'shared.txt'
            other=self.root/'other.txt'
            for file,sid in [(shared,'S-1-15-2-1'),(other,'S-1-15-2-123-456-789-321-654-987-345')]:
                file.write_text('fixture')
                subprocess.run(['icacls.exe',str(file),'/grant:r','*'+sid+':R','/Q'],check=True)
            interface=socket.socket()
            self.addCleanup(interface.close)
            interface.bind((socket.gethostbyname(socket.gethostname()),0))
            interface.listen()
            with socket.create_connection(interface.getsockname(),timeout=2):
                interface.accept()[0].close()
            self.config['args'].extend(map(str,[shared,other,*interface.getsockname()]))
        scratch=Path(tempfile.gettempdir())
        before=set(scratch.glob('fw-*'))
        if native:
            from concurrent.futures import ThreadPoolExecutor
            with ThreadPoolExecutor(max_workers=1) as pool:
                first=pool.submit(self.execute)
                for _ in range(400):
                    log=self.root/'output.log'
                    if log.exists():break
                    if first.done():self.fail(str(first.result()))
                    time.sleep(.05)
                else:self.fail("First worker never reached file test")
                [active]=set(scratch.glob('fw-*'))-before
                target=active/'c'/source.name
                self.assertEqual(target.read_bytes(),source.read_bytes())
                peer=GuardTest()
                peer.setUp()
                self.addCleanup(peer.doCleanups)
                peer.config.update(jdk=runtime,capture=peer.root/'captured',out=peer.root/'job-456'/'result',
                                   classes=peer.root/'job-456'/'empty',args=['peer-check',str(target)])
                for k in ['capture','out','classes']:peer.config[k].mkdir(parents=True)
                second=peer.execute()
                self.assertEqual(second.returncode,0,(second.stderr,(peer.root/'output.log').read_bytes()))
                self.assertFalse(first.done())
                self.assertTrue(target.is_file())
                print("Concurrent job input denied")
                result=first.result()
        else:
            result=self.execute()
        self.assertFalse(set(scratch.glob('fw-*'))-before)
        if native and (self.root/"output.log").exists():print((self.root/"output.log").read_text()[:512])
        self.assertEqual(result.returncode,0,(result.stderr,(self.root/'output.log').read_bytes()
                         if (self.root/'output.log').exists() else b''))
        if native:
            interface.settimeout(.2)
            with self.assertRaises(TimeoutError):
                interface.accept()
        listener.settimeout(0.2)
        with self.assertRaises(TimeoutError):
            listener.accept()
        self.assertEqual((out/'result.txt').read_text(),'ok')
        self.assertEqual(self.config['ack'].read_text(),self.config['id'])
        self.assertFalse(list(self.root.glob('w-*')))


if __name__ == '__main__':
    unittest.main()
