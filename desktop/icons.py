"""Run from the repository root on Mac to regenerate both icons."""
import subprocess,struct,tempfile
from pathlib import Path
with tempfile.TemporaryDirectory() as d:
    subprocess.run(['swift','-module-cache-path',d+'/modules','desktop/Icon.swift',d],check=True)
    data=b''
    for code,s in [('icp4',16),('icp5',32),('icp6',64),('ic07',128),('ic08',256),('ic09',512),('ic10',1024),('ic11',32),('ic12',64),('ic13',256),('ic14',512)]:
        ratio=2 if s in (64,1024) or code in ('ic11','ic13','ic14') else 1
        png=(Path(d)/('icon_%dx%d%s.png'%(s//ratio,s//ratio,'@2x' if ratio==2 else ''))).read_bytes()
        assert struct.unpack('>II',png[16:24])==(s,s)
        data+=struct.pack('>4sI',code.encode(),len(png)+8)+png
    Path('assets/Friel.icns').write_bytes(struct.pack('>4sI',b'icns',len(data)+8)+data)
