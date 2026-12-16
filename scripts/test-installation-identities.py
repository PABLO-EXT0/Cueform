#!/usr/bin/env python3
"""Exercise both preparation paths in disposable copies, without touching user data."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
root = Path(__file__).resolve().parents[1]
# Canonical Cueform artwork must survive legacy identity preparation byte-for-byte.
artwork = [p for base in (root / 'src-tauri/icons', root / 'src-tauri/gen/android/app/src/main/res')
           for p in base.rglob('*') if p.is_file() and
           (base.name == 'icons' or p.parent.name.startswith(('mipmap', 'drawable')))]
for platform, product in [('android', 'Vesper'), ('desktop', 'Vesper'), ('desktop', 'AGMusic'), ('desktop', 'Adapter')]:
    with tempfile.TemporaryDirectory() as d:
        dest = Path(d) / 'app'
        shutil.copytree(root, dest, ignore=shutil.ignore_patterns('.git', 'node_modules', 'target', 'dist'))
        command = ['python3', str(dest / 'scripts/prepare-legacy-install.py'), '--platform', platform, '--version', '0.1.73']
        command += ['--windows-adapter'] if product == 'Adapter' else ['--desktop-product', product]
        subprocess.run(command, check=True)
        for asset in artwork:
            assert asset.read_bytes() == (dest / asset.relative_to(root)).read_bytes(), f'Artwork changed: {asset}'
        conf = json.loads((dest / 'src-tauri/tauri.conf.json').read_text())
        assert conf['identifier'] == 'com.agmusic.app'
        assert conf['bundle']['windows']['nsis']['installerIcon'] == 'icons/icon.ico'
        assert conf['bundle']['windows']['nsis']['uninstallerIcon'] == 'icons/icon.ico'
        assert conf['app']['windows'][0]['title'] == 'Cueform'
        assert conf['plugins']['updater']['endpoints'][0].endswith('/releases/latest/download/latest.json')
        if platform == 'android':
            gradle = (dest / 'src-tauri/gen/android/app/build.gradle.kts').read_text()
            assert 'applicationId = "com.agmusic.app"' in gradle
            remote = (dest / 'src-tauri/gen/android/app/src/main/java/com/agmusic/app/RemoteNative.kt').read_text()
            assert '"vesper_remote_native"' in remote
            assert 'package com.agmusic.app' in remote
            assert (dest / 'src-tauri/gen/android/app/src/main/java/com/agmusic/app/MainActivity.kt').is_file()
            assert (dest / 'crates/tauri-plugin-android-audio/android/src/main/java/com/agmusic/audio/AudioPlugin.kt').is_file()
            assert conf['productName'] == 'Cueform'
        else:
            assert conf['productName'] == ('Cueform' if product == 'Adapter' else product)
            if product == 'Adapter':
                assert conf['bundle']['windows']['nsis']['template'] == 'nsis/legacy-adapter.nsi'
            assert 'name = "agmusic"' in (dest / 'src-tauri/Cargo.toml').read_text()
        result = subprocess.run(['python3', str(dest / 'scripts/prepare-legacy-install.py'), '--platform', platform, '--version', '0.1.73'], capture_output=True)
        assert result.returncode != 0, 'must reject a second mutation'
assert json.loads((root / 'src-tauri/tauri.conf.json').read_text())['identifier'] == 'com.cueform'
print('Cueform artwork preserved for Android and both desktop identities. Preparation and repeat-mutation guards passed; default Cueform identity preserved.')
