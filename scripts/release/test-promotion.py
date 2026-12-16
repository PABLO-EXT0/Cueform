import importlib.util,json,os,pathlib,tempfile,unittest
from unittest.mock import patch
s=importlib.util.spec_from_file_location('promotion',pathlib.Path(__file__).with_name('promotion.py'));m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class Tests(unittest.TestCase):
 def test_no_mutations_outside_protected_main_job(self):
  with patch.dict(os.environ,{},clear=True):
   with self.assertRaises(AssertionError):m.mutation_guard()
 def test_plan_binds_all_bytes_and_identity(self):
  with tempfile.TemporaryDirectory() as td:
   root=pathlib.Path(td);(root/'assets').mkdir();(root/'assets'/'latest.json').write_bytes(b'fixture')
   p={'sourceRun':m.SOURCE_RUN,'sourceCommit':m.SOURCE_SHA,'version':m.VERSION,'tag':m.TAG,'assets':[{'name':'latest.json','sha256':m.digest(b'fixture')} ]}
   p['planSHA256']=m.digest(json.dumps(p,sort_keys=True,separators=(',',':')).encode());m.write_json(root/'plan.json',p)
   self.assertEqual(m.load_plan(root)['tag'],m.TAG)
   (root/'assets'/'latest.json').write_bytes(b'tampered')
   with self.assertRaises(AssertionError):m.load_plan(root)
 def test_stage_can_only_create_draft_without_latest(self):
  calls=[];p={'assets':[],'planSHA256':'fixture'}
  def fake(path,method='GET',body=None):
   calls.append((path,method,body))
   if method=='POST':return {'id':2,'draft':True}
   if path=='releases/2/assets':return []
   raise AssertionError(path)
  with tempfile.TemporaryDirectory() as td,patch.object(m,'mutation_guard'),patch.object(m,'ensure_gate'),patch.object(m,'load_plan',return_value=p),patch.object(m,'assert_snapshot'),patch.object(m,'candidate_release',return_value=None),patch.object(m,'verify_release'),patch.object(m,'gh',side_effect=fake):
   m.stage(pathlib.Path(td))
  writes=[c for c in calls if c[1]!='GET'];self.assertEqual(len(writes),1);self.assertTrue(writes[0][2]['draft']);self.assertEqual(writes[0][2]['make_latest'],'false')
 def test_cutover_checks_runtime_before_any_release_mutation(self):
  with tempfile.TemporaryDirectory() as td,patch.object(m,'mutation_guard'),patch.object(m,'ensure_gate'),patch.object(m,'load_plan',return_value={}),patch.object(m,'runtime_gate',side_effect=AssertionError('runtime incomplete')),patch.object(m,'gh') as api:
   with self.assertRaises(AssertionError):m.promote(pathlib.Path(td),'1')
   api.assert_not_called()
 def test_snapshot_rejects_concurrent_channel_change(self):
  p={'snapshot':{'latestId':1,'legacySHA256':'old','modernSHA256':'modern','modernReleaseId':3,'channelReleaseId':4}}
  changed=dict(p['snapshot'],modernSHA256='new')
  with patch.object(m,'snapshot',return_value=changed):
   with self.assertRaises(AssertionError):m.assert_snapshot(p)
 def test_rollback_only_restores_prior_latest_and_preserves_current_modern(self):
  writes=[];p={'snapshot':{'latestId':1,'legacySHA256':m.digest(b'old')}}
  def api(path,method='GET',body=None):
   if method=='PATCH':writes.append((path,body));return {}
   return {'id':2}
  with tempfile.TemporaryDirectory() as td,patch.object(m,'mutation_guard'),patch.object(m,'ensure_gate'),patch.object(m,'load_plan',return_value=p),patch.object(m,'candidate_release',return_value={'id':2}),patch.object(m,'gh',side_effect=api),patch.object(m,'feeds',side_effect=[(b'new',b'modern now'),(b'old',b'modern now')]):
   m.rollback(pathlib.Path(td))
  self.assertEqual(writes,[('releases/1',{'make_latest':'true'})])
unittest.main()
