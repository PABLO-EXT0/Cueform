#!/usr/bin/env python3
"""Compile-only adapter check using an already built Windows executable.
This does not sign, install, publish or access user data. Run on Linux or Windows
with makensis available. The ordinary release build uses Tauri's template renderer.
"""
import argparse
from pathlib import Path
import subprocess
import tempfile
p=argparse.ArgumentParser(description=__doc__)
p.add_argument('--makensis',required=True)
p.add_argument('--binary',required=True)
p.add_argument('--output',required=True)
p.add_argument('--version',default='0.1.74')
a=p.parse_args()
root=Path(__file__).resolve().parents[2]
version=a.version.split('.')
if len(version)!=3 or any(not x.isdigit() for x in version):p.error('numeric major.minor.patch required')
values={'version':a.version,'version_with_build':a.version+'.0',
        'out_file':str(Path(a.output).resolve()),'main_binary_path':str(Path(a.binary).resolve()),
        'installer_icon':str(root/'src-tauri/icons/icon.ico'),
        'uninstaller_icon':str(root/'src-tauri/icons/icon.ico')}
s=(root/'src-tauri/nsis/legacy-adapter.nsi').read_text()
for key,value in values.items():
    # Values here are build metadata, not shell or NSIS code.
    if '"' in value or '$' in value or '\n' in value:p.error('unsupported character in build path')
    s=s.replace('{{'+key+'}}',value)
if '{{' in s:raise SystemExit('unresolved template metadata')
with tempfile.TemporaryDirectory() as d:
    script=Path(d)/'adapter.nsi';script.write_text(s)
    subprocess.run([a.makensis,'-WX','-V3',str(script)],check=True)
