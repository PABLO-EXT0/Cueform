import copy
import importlib.util
from pathlib import Path
import unittest
spec = importlib.util.spec_from_file_location('upgrade_plan', Path(__file__).with_name('plan-upgrade.py'))
module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)

def registration(product, path, **kwargs):
    row = dict(hive='CurrentUser', view='Registry64', product=product,
               key=module.PREFIX + product, installLocation=path,
               uninstallString='"' + path + r'\uninstall.exe"',
               mainBinaryName='cueform.exe' if product == 'Cueform' else 'agmusic.exe',
               binaryExists=True, version='0.1.18' if product == 'AGMusic' else '0.1.71')
    row.update(kwargs); return row

class PlanningTests(unittest.TestCase):
    def test_both_historic_identities_keep_their_own_paths(self):
        for product in ('AGMusic', 'Vesper'):
            with self.subTest(product=product):
                row = registration(product, 'C:\\Users\\Tester\\AppData\\Local\\' + product)
                before = copy.deepcopy(row)
                result = module.plan({'registrations': [row]})
                self.assertEqual(result['status'], 'ready-for-native-validation')
                self.assertEqual(result['target']['packagingIdentity'], product)
                self.assertEqual(result['target']['path'], module.canonical(row['installLocation']))
                self.assertFalse(result['writesAllowed']); self.assertEqual(row, before)
    def test_two_installs_require_explicit_choice(self):
        rows = [registration('AGMusic', r'C:\Apps\AGMusic'), registration('Vesper', r'D:\MusicPlayer')]
        self.assertEqual(module.plan({'registrations': rows})['status'], 'selection-required')
        result = module.plan({'registrations': rows}, 'CurrentUser/Registry64/AGMusic')
        self.assertEqual(result['target']['path'], r'c:\apps\agmusic')
    def test_existing_cueform_is_protected(self):
        rows = [registration('Vesper', r'C:\Apps\Vesper'), registration('Cueform', r'C:\Apps\Cueform')]
        self.assertEqual(module.plan({'registrations': rows})['protectedCueformPaths'], [r'c:\apps\cueform'])
        rows[0]['installLocation'] = r'C:\Apps\Cueform\legacy'
        rows[0]['uninstallString'] = r'C:\Apps\Cueform\legacy\uninstall.exe'
        self.assertEqual(module.plan({'registrations': rows})['status'], 'blocked')
    def test_registry_conflicts_do_not_choose_a_default(self):
        good = registration('Vesper', r'C:\Apps\Vesper')
        for patch in [dict(uninstallString=r'C:\Elsewhere\uninstall.exe'), dict(binaryExists=False),
                      dict(installLocation='C:\\'), dict(mainBinaryName='cueform.exe'), dict(view='unknown')]:
            row = dict(good, **patch)
            with self.subTest(patch=patch): self.assertEqual(module.plan({'registrations': [row]})['status'], 'blocked')
        self.assertEqual(module.plan({'registrations': [good, good]})['status'], 'blocked')
    def test_shared_registry_views_are_not_two_installations(self):
        first = registration('Vesper', r'C:\Apps\Vesper')
        alias = dict(first, view='Registry32')
        self.assertEqual(module.plan({'registrations': [first, alias]})['status'], 'ready-for-native-validation')
        conflict = dict(alias, version='0.1.69')
        self.assertEqual(module.plan({'registrations': [first, conflict]})['status'], 'blocked')

    def test_scope_and_absent_legacy_installs(self):
        self.assertEqual(module.plan({'registrations': []})['status'], 'no-legacy-install')
        row = registration('Vesper', r'C:\Program Files\Vesper', hive='LocalMachine')
        self.assertEqual(module.plan({'registrations': [row]})['target']['scope'], 'LocalMachine')

unittest.main()
