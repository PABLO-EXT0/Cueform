#!/usr/bin/env python3
"""Read-only Windows upgrade planner. This is NOT an installer or release gate pass.
Input: collect-installations.ps1 JSON on stdin. An optional --select registration ID
records an explicit choice; it never authorizes writes or resolves bad registry data.
"""
import argparse
import json
import ntpath
import re
import sys

PREFIX = 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\'

def canonical(path):
    return ntpath.normcase(ntpath.normpath(path.strip().strip('"')))

def plan(snapshot, selected=None):
    candidates, protected, errors = [], [], []
    seen = set()
    aliases = {}
    for row in snapshot.get('registrations', []):
        product = row.get('product')
        if product not in ('AGMusic', 'Vesper', 'CueformLegacy', 'Cueform'):
            errors.append('Unknown registered product'); continue
        ident = '/'.join(str(row.get(k, '')) for k in ('hive', 'view', 'product'))
        if row.get('hive') not in ('CurrentUser', 'LocalMachine') or row.get('view') not in ('Registry64', 'Registry32'):
            errors.append('Unknown registry scope'); continue
        if row.get('key') != PREFIX + product or ident in seen:
            errors.append('Duplicate or inconsistent registry identity'); continue
        seen.add(ident)
        # Some registry keys are shared across 32/64-bit views. Collapse only
        # identical observations of one hive/product, never different installs.
        alias = (row['hive'], product, canonical(row.get('installLocation', '')),
                 canonical(row.get('uninstallString', '')), row.get('mainBinaryName', '').lower(),
                 row.get('version', ''), row.get('binaryExists'))
        if alias in aliases:
            continue
        aliases[alias] = ident
        location = canonical(row.get('installLocation', ''))
        # Registry data is untrusted: accept a drive-qualified absolute path only.
        if not re.match(r'^[a-z]:\\', location) or location == ntpath.splitdrive(location)[0] + '\\':
            errors.append(f'{ident}: invalid installation path'); continue
        if product == 'Cueform':
            protected.append(location); continue
        if row.get('mainBinaryName', '').lower() != 'agmusic.exe' or not row.get('binaryExists'):
            errors.append(f'{ident}: missing or unexpected executable'); continue
        expected_uninstaller = canonical(ntpath.join(location, 'uninstall.exe'))
        if canonical(row.get('uninstallString', '')) != expected_uninstaller:
            errors.append(f'{ident}: uninstaller path does not match installation'); continue
        candidates.append({'id': ident, 'packagingIdentity': product, 'path': location,
                           'version': row.get('version', ''), 'scope': row['hive']})
    paths = [c['path'] for c in candidates]
    if len(paths) != len(set(paths)):
        errors.append('Multiple registrations point to the same install; reconcile explicitly')
    if any(p == q or p.startswith(q + '\\') or q.startswith(p + '\\') for p in paths for q in protected):
        errors.append('Legacy install overlaps a protected Cueform installation')
    if errors:
        return {'status': 'blocked', 'reasons': errors, 'writesAllowed': False}
    if not candidates:
        return {'status': 'no-legacy-install', 'writesAllowed': False}
    matches = [c for c in candidates if c['id'] == selected] if selected else candidates
    if (not selected and len(candidates) > 1) or len(matches) != 1:
        return {'status': 'selection-required', 'candidates': candidates, 'writesAllowed': False}
    return {'status': 'ready-for-native-validation', 'target': matches[0],
            'dataIdentity': 'com.agmusic.app', 'database': 'agmusic.db',
            'protectedCueformPaths': protected, 'writesAllowed': False,
            'note': 'Only a tested signed installer may perform the upgrade; do not uninstall.'}

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--select')
    args = parser.parse_args()
    print(json.dumps(plan(json.load(sys.stdin), args.select), indent=2))
