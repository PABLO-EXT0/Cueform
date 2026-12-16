#!/usr/bin/env python3
"""Prepare a disposable checkout for a Cueform update of a pre-rebrand install.
Never run in a working user installation. Does not publish or access user data.
Build with --features legacy-install after this step.
"""
import argparse
import json
from pathlib import Path

p = argparse.ArgumentParser(description=__doc__)
p.add_argument('--platform', required=True, choices=['android', 'desktop'])
p.add_argument('--version', required=True)
p.add_argument('--desktop-product', choices=['AGMusic', 'Vesper'], default='Vesper',
               help='Internal historical installer identity; choose from registry evidence')
p.add_argument('--windows-adapter', action='store_true', help='Use the single-installer Windows compatibility adapter')
a = p.parse_args()
if a.windows_adapter and a.platform != 'desktop':
    p.error('--windows-adapter requires --platform desktop')
parts = a.version.split('.')
if len(parts) != 3 or any(not x.isdigit() for x in parts) or tuple(map(int, parts)) <= (0, 1, 72):
    p.error('version must be a numeric triplet greater than 0.1.72')
root = Path(__file__).resolve().parents[1]
def replace(path, before, after):
    f = root / path
    s = f.read_text()
    if before not in s:
        raise SystemExit(f'Expected source marker missing: {path}: {before}')
    f.write_text(s.replace(before, after))
conf = root / 'src-tauri/tauri.conf.json'
j = json.loads(conf.read_text())
if a.windows_adapter and (j['bundle'].get('resources') or j['bundle'].get('externalBin')):
    raise SystemExit('Windows adapter currently supports the audited executable-only payload')
if j['identifier'] != 'com.cueform':
    raise SystemExit('Use a fresh Cueform checkout; variant was already prepared')
j['identifier'] = 'com.agmusic.app'
j['version'] = a.version
j['plugins']['updater']['endpoints'] = ['https://github.com/PABLO-EXT0/Cueform/releases/latest/download/latest.json']
if a.platform == 'desktop':
    # Tauri NSIS derives its install/uninstall paths from productName; preserve it.
    # Window title, tray, UI, icon and artwork continue to say Cueform.
    j['productName'] = 'Cueform' if a.windows_adapter else a.desktop_product
    if a.windows_adapter:
        j['bundle']['windows']['nsis']['template'] = 'nsis/legacy-adapter.nsi'
    replace('src-tauri/Cargo.toml', 'name = "cueform"', 'name = "agmusic"')
conf.write_text(json.dumps(j, indent=2) + '\n')
f = root / 'package.json'
j = json.loads(f.read_text()); j['version'] = a.version
f.write_text(json.dumps(j, indent=2) + '\n')
replace('Cargo.toml', 'version = "0.1.0"', f'version = "{a.version}"')
if a.platform == 'android':
    replace('src-tauri/gen/android/app/build.gradle.kts', 'com.cueform', 'com.agmusic.app')
    # Preserve activity/widget/service class names, notification settings and prefs.
    # Native library name and frontend bridge names remain paired with Cueform code.
    for base, old, new in [
        ('src-tauri/gen/android/app/src', 'com.cueform', 'com.agmusic.app'),
        ('crates/tauri-plugin-android-audio', 'com.cueform.audio', 'com.agmusic.audio'),
    ]:
        for f in (root / base).rglob('*'):
            if f.is_file() and f.suffix in ('.kt', '.kts', '.xml', '.rs'):
                s = f.read_text()
                s = s.replace(old, new)
                s = s.replace('"cueform_remote_native"', '"vesper_remote_native"')
                s = s.replace('"cueform_remote"', '"vesper_remote"')
                s = s.replace('"cueform_downloads"', '"agmusic_downloads"')
                f.write_text(s)
    # Tauri validates the Java directory against the bundle identifier before
    # building. Changing only package declarations is insufficient.
    for before, after in [
        ('src-tauri/gen/android/app/src/main/java/com/cueform',
         'src-tauri/gen/android/app/src/main/java/com/agmusic/app'),
        ('crates/tauri-plugin-android-audio/android/src/main/java/com/cueform/audio',
         'crates/tauri-plugin-android-audio/android/src/main/java/com/agmusic/audio'),
    ]:
        source, destination = root / before, root / after
        destination.parent.mkdir(parents=True, exist_ok=True)
        source.rename(destination)
print(f'Prepared {a.platform} legacy identity for Cueform {a.version}. Build with --features legacy-install.')
