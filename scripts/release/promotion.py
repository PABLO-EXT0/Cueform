"""Pinned-artifact promotion. prepare/snapshot are read-only to GitHub.
Mutations require a protected Actions job on main; never run during readiness CI.
"""
import argparse,base64,hashlib,json,os,pathlib,re,shutil,subprocess,urllib.parse,urllib.request,zipfile
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
REPO='PABLO-EXT0/Cueform';SOURCE_RUN=49757818255;SOURCE_SHA='de026193c14eeeb83baabcd0d7041331eafd2bff';VERSION='0.1.73';TAG='cueform-legacy-v'+VERSION
WINDOWS_SHA='2f4b139948838aa23106550f1b292255ffcb9d6cdbf8839bb6e71b03d8bab825'
ZIP_SHA={'windows-artifacts':'2aeaa08b8ea41fb5bb3f126baa1add813e70a873dacf9e80da8223924e6deb1b','linux-artifacts':'3ba816e5a8763ab133ea847f3abe9eaa410ef01c0a3ecb84d719136da9347d9c','android-artifacts':'7e8a5bbf0cb3ada5f2ee4b007dea95ba0b4d1c6a8abcbd12344b7c9ce4a4b974'}
def digest(b):return hashlib.sha256(b).hexdigest()
def write_json(p,d):pathlib.Path(p).write_text(json.dumps(d,indent=2,sort_keys=True)+'\n')
def mutation_guard():
 assert os.environ.get('GITHUB_ACTIONS')=='true' and os.environ.get('GITHUB_REF')=='refs/heads/main' and os.environ.get('CUEFORM_PROTECTED_JOB')=='release','writes require the protected release job on main'
def gh(path,method='GET',body=None):
 if method!='GET':mutation_guard()
 cmd=['gh','api',f'repos/{REPO}/'+path,'--method',method]
 if body is not None:cmd+=['--input','-']
 return json.loads(subprocess.check_output(cmd,input=json.dumps(body).encode() if body is not None else None))
def raw_api(path):
 accept='application/octet-stream' if path.startswith('releases/assets/') else 'application/json'
 return subprocess.check_output(['gh','api',f'repos/{REPO}/'+path,'-H','Accept: '+accept])
def public(url):
 assert urllib.parse.urlsplit(url).scheme=='https'
 with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'Cueform-release-verification'}),timeout=60) as r:return r.read()
def feeds():
 legacy=public(f'https://github.com/{REPO}/releases/latest/download/latest.json')
 alias=public('https://github.com/PABLO-EXT0/agmusic/releases/latest/download/latest.json')
 modern=public(f'https://github.com/{REPO}/releases/download/cueform-channel/latest.json')
 assert legacy==alias,'old repository alias differs from legacy feed'
 return legacy,modern
def snapshot():
 latest=gh('releases/latest');channel=gh('releases/tags/cueform-channel');legacy,modern=feeds();m=json.loads(modern)
 tags=set()
 for entry in m['platforms'].values():
  u=urllib.parse.urlsplit(entry['url']);parts=u.path.split('/')
  assert u.scheme=='https' and u.hostname=='github.com' and '/releases/download/' in u.path
  assert parts[1].lower()=='pablo-ext0' and parts[2].lower() in ('cueform','agmusic')
  tags.add(parts[5])
 assert len(tags)==1
 modern_tag=tags.pop();assert modern_tag.startswith('cueform-v')
 modern_release=gh('releases/tags/'+modern_tag)
 assert not channel['draft'] and channel['prerelease'] and not modern_release['draft'] and modern_release['prerelease']
 assert latest['id'] not in (channel['id'],modern_release['id']) and not latest['prerelease'] and not latest['draft']
 config=gh('contents/src-tauri/tauri.conf.json?ref='+modern_tag)
 modern_config=json.loads(base64.b64decode(config['content']))
 assert modern_config['identifier']=='com.cueform'
 assert all('/releases/download/cueform-channel/latest.json' in u for u in modern_config['plugins']['updater']['endpoints'])
 names={a['name'] for a in modern_release['assets']}
 assert all(urllib.parse.unquote(urllib.parse.urlsplit(e['url']).path.rsplit('/',1)[1]) in names and urllib.parse.unquote(urllib.parse.urlsplit(e['url']).path.rsplit('/',1)[1]).startswith('Cueform') for e in m['platforms'].values())
 return {'latestId':latest['id'],'latestTag':latest['tag_name'],'legacySHA256':digest(legacy),'legacyManifestBase64':base64.b64encode(legacy).decode(),'modernSHA256':digest(modern),'modernVersion':m['version'],'modernTag':modern_tag,'modernReleaseId':modern_release['id'],'channelReleaseId':channel['id'],'modernManifest':m}
def ensure_gate():
 e=gh('environments/release')
 assert any(r['type']=='required_reviewers' and r.get('reviewers') for r in e.get('protection_rules',[])),'release environment has no observable required-reviewer gate'
def key_at(tag):return json.loads(base64.b64decode(gh('contents/src-tauri/tauri.conf.json?ref='+tag)['content']))['plugins']['updater']['pubkey']
def signature_check(data,text,key,require_version=False):
 k=base64.b64decode(base64.b64decode(key).decode().splitlines()[1]);lines=base64.b64decode(text.strip()).decode().splitlines();s=base64.b64decode(lines[1]);assert s[2:10]==k[2:10] and s[:2] in (b'ED',b'Ed')
 p=Ed25519PublicKey.from_public_bytes(k[10:]);p.verify(s[10:],hashlib.blake2b(data,digest_size=64).digest() if s[:2]==b'ED' else data)
 comment=lines[2];assert comment.startswith('trusted comment: ');comment=comment[17:]
 p.verify(base64.b64decode(lines[3]),s[10:]+comment.encode())
 signed=next((x[8:] for x in comment.split('\t') if x.startswith('version:')),None)
 assert (not require_version or signed) and (signed is None or signed.lstrip('v')==VERSION),'signed version mismatch'
def apk_tools():
 sdk=pathlib.Path(os.environ.get('ANDROID_HOME',os.environ.get('ANDROID_SDK_ROOT','/usr/local/lib/android/sdk')))
 roots=sorted((sdk/'build-tools').glob('*'),key=lambda p:[int(n) if n.isdigit() else n for n in re.split(r'(\d+)',p.name)])
 return next((r for r in reversed(roots) if (r/'apksigner').exists() and (r/'aapt2').exists()),None)
def apk_check(path,package,version=None):
 tools=apk_tools();assert tools,'Android verification tools unavailable'
 info=subprocess.check_output([str(tools/'aapt2'),'dump','badging',str(path)],text=True)
 match=re.search(r"package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'",info);assert match and match[1]==package and (version is None or match[3]==version)
 cert=subprocess.check_output([str(tools/'apksigner'),'verify','--print-certs',str(path)],text=True)
 certs=re.findall(r'certificate SHA-256 digest: ([a-fA-F0-9]+)',cert);assert certs
 return {'package':package,'versionCode':int(match[2]),'versionName':match[3],'certificateSHA256':certs}
def source_artifacts(out):
 run=gh(f'actions/runs/{SOURCE_RUN}');assert run['head_sha']==SOURCE_SHA and run['conclusion']=='success'
 jobs=gh(f'actions/runs/{SOURCE_RUN}/jobs')['jobs'];assert all(j['conclusion']=='success' for j in jobs)
 assert {'Native Windows upgrade (clean)','Native Windows upgrade (AGMusic)','Native Windows upgrade (Vesper)','Native Windows upgrade (dual)'}.issubset({j['name'] for j in jobs})
 artifacts=gh(f'actions/runs/{SOURCE_RUN}/artifacts')['artifacts'];result={}
 for name,sha in ZIP_SHA.items():
  found=[a for a in artifacts if a['name']==name and not a['expired']];assert len(found)==1
  a=found[0];assert a['digest']=='sha256:'+sha
  data=raw_api(f"actions/artifacts/{a['id']}/zip");assert digest(data)==sha
  zpath=out/(name+'.zip');zpath.write_bytes(data);folder=out/name;folder.mkdir()
  with zipfile.ZipFile(zpath) as z:
   for n in z.namelist():assert pathlib.PurePosixPath(n).name==n,'unexpected nested artifact path'
   z.extractall(folder)
  result[name]=folder
 return result
def one(folder,pattern):
 files=list(folder.glob(pattern));assert len(files)==1,(folder,pattern);return files[0]
def prepare(out):
 out.mkdir(parents=True,exist_ok=False);ensure_gate();before=snapshot();inputs=source_artifacts(out)
 final=out/'assets';final.mkdir();w=inputs['windows-artifacts'];l=inputs['linux-artifacts'];a=inputs['android-artifacts']
 record=json.loads((w/'artifact-record.json').read_text());assert record['sourceCommit']==SOURCE_SHA and record['version']==VERSION and record['sha256']==WINDOWS_SHA
 exe=one(w,'*-setup.exe');image=one(l,'*.AppImage');deb=one(l,'*.deb');apk=one(a,'*.apk')
 assert digest(exe.read_bytes())==WINDOWS_SHA and exe.read_bytes().startswith(b'MZ') and image.read_bytes().startswith(b'\x7fELF')
 for tag in ['v0.1.18','v0.1.71']:
  key=key_at(tag);signature_check(exe.read_bytes(),pathlib.Path(str(exe)+'.sig').read_text(),key,True);signature_check(image.read_bytes(),pathlib.Path(str(image)+'.sig').read_text(),key)
 legacy_apk=apk_check(apk,'com.agmusic.app',VERSION)
 old_release=gh('releases/tags/v0.1.71');old_asset=next(x for x in old_release['assets'] if x['name']=='Vesper-0.1.71-android-arm64.apk')
 old=out/'baseline.apk';old.write_bytes(public(old_asset['browser_download_url']));baseline=apk_check(old,'com.agmusic.app','0.1.71')
 assert legacy_apk['versionCode']>baseline['versionCode'] and legacy_apk['certificateSHA256']==baseline['certificateSHA256']
 modern_url=before['modernManifest']['platforms']['android-aarch64']['url'];modern=out/'modern.apk';modern.write_bytes(public(modern_url));modern_apk=apk_check(modern,'com.cueform',before['modernVersion'])
 files=[exe,pathlib.Path(str(exe)+'.sig'),image,pathlib.Path(str(image)+'.sig'),deb,apk,pathlib.Path(str(apk)+'.sha256')]
 ds=pathlib.Path(str(deb)+'.sig')
 if ds.exists():files.append(ds)
 assert pathlib.Path(str(apk)+'.sha256').read_text().split()[0]==digest(apk.read_bytes())
 for f in files:shutil.copyfile(f,final/f.name)
 base=f'https://github.com/{REPO}/releases/download/{TAG}/'
 platforms={'windows-x86_64':{'url':base+urllib.parse.quote(exe.name),'signature':pathlib.Path(str(exe)+'.sig').read_text().strip()},'linux-x86_64':{'url':base+urllib.parse.quote(image.name),'signature':pathlib.Path(str(image)+'.sig').read_text().strip()},'android-aarch64':{'url':base+urllib.parse.quote(apk.name),'signature':'','sha256':digest(apk.read_bytes())}}
 manifest={'version':VERSION,'notes':'Cueform compatibility update preserving existing installation and user-data identities.','platforms':platforms}
 write_json(final/'latest.json',manifest)
 assets=[{'name':p.name,'sha256':digest(p.read_bytes()),'size':p.stat().st_size} for p in sorted(final.iterdir())]
 plan={'sourceRun':SOURCE_RUN,'sourceCommit':SOURCE_SHA,'version':VERSION,'tag':TAG,'assets':assets,'snapshot':before,'legacyAndroid':legacy_apk,'modernAndroid':modern_apk,'manifestSHA256':digest((final/'latest.json').read_bytes())}
 plan['planSHA256']=digest(json.dumps(plan,sort_keys=True,separators=(',',':')).encode());write_json(out/'plan.json',plan)
 # Do not retain test manifests, baseline packages or input ZIPs in the approved bundle.
 for p in out.iterdir():
  if p.name not in ('plan.json','assets'):
   shutil.rmtree(p) if p.is_dir() else p.unlink()
 return plan
def load_plan(root):
 p=json.loads((root/'plan.json').read_text());sha=p.pop('planSHA256');assert digest(json.dumps(p,sort_keys=True,separators=(',',':')).encode())==sha;p['planSHA256']=sha
 assert p['sourceRun']==SOURCE_RUN and p['sourceCommit']==SOURCE_SHA and p['version']==VERSION and p['tag']==TAG
 assert {f.name for f in (root/'assets').iterdir()}=={a['name'] for a in p['assets']}
 for a in p['assets']:assert digest((root/'assets'/a['name']).read_bytes())==a['sha256']
 return p
def candidate_release():
 r=subprocess.run(['gh','api',f'repos/{REPO}/releases/tags/{TAG}'],capture_output=True)
 if r.returncode:
  assert b'404' in r.stderr,'cannot inspect candidate release';return None
 return json.loads(r.stdout)
def verify_release(r,p):
 assert r['tag_name']==TAG and r['target_commitish']==SOURCE_SHA and not r['prerelease']
 listed={a['name']:a for a in gh(f"releases/{r['id']}/assets")};assert set(listed)=={a['name'] for a in p['assets']},'release assets differ from exact plan'
 for a in p['assets']:assert digest(raw_api(f"releases/assets/{listed[a['name']]['id']}"))==a['sha256']
def assert_snapshot(p):
 current=snapshot();expected=p['snapshot']
 assert all(current[k]==expected[k] for k in ['latestId','legacySHA256','modernSHA256','modernReleaseId','channelReleaseId']),'live state changed since draft plan; stop and review'
def stage(root):
 mutation_guard();ensure_gate();p=load_plan(root);assert_snapshot(p);r=candidate_release()
 if r is None:r=gh('releases','POST',{'tag_name':TAG,'target_commitish':SOURCE_SHA,'name':'Cueform '+VERSION+' — compatible in-place update','body':'Compatibility channel: retains existing package/installer and user-data identities. Existing com.cueform installations keep their separate channel.','draft':True,'prerelease':False,'make_latest':'false'})
 assert r['draft'],'refusing to overwrite a public release'
 listed={a['name']:a for a in gh(f"releases/{r['id']}/assets")}
 assert set(listed).issubset({a['name'] for a in p['assets']})
 for a in p['assets']:
  if a['name'] in listed:assert digest(raw_api(f"releases/assets/{listed[a['name']]['id']}"))==a['sha256'],'draft asset conflict'
  else:subprocess.run(['gh','release','upload',TAG,str(root/'assets'/a['name']),'--repo',REPO],check=True)
 verify_release(r,p);assert_snapshot(p);write_json(root/'stage-result.json',{'releaseId':r['id'],'tag':TAG,'draft':True,'planSHA256':p['planSHA256'],'sourceCommit':SOURCE_SHA})
def runtime_gate(run_id):
 run=gh(f'actions/runs/{run_id}');assert run['conclusion']=='success' and run['name']=='Cueform release readiness (no publication)' and run['head_branch']=='staging/cueform-release-readiness'
 artifacts=gh(f'actions/runs/{run_id}/artifacts')['artifacts'];a=next(x for x in artifacts if x['name']=='real-settings-runtime-result' and not x['expired'])
 import io
 with zipfile.ZipFile(io.BytesIO(raw_api(f"actions/artifacts/{a['id']}/zip"))) as z:
  names=z.namelist();assert len(names)==1;r=json.loads(z.read(names[0]))
 assert r['sourceArtifactCommit']==SOURCE_SHA and r['artifactSHA256']==WINDOWS_SHA
 assert all(r.get(k) is True for k in ['realSettingsUpdater','relaunch','libraryPreserved','settingsPreserved','accountPreserved','keyringPreserved','playbackStatePreserved','playbackVerified']),'runtime/playback gate not complete; do not publish'
 return {'runId':int(run_id),'headCommit':run['head_sha'],'reportSHA256':digest(json.dumps(r,sort_keys=True).encode())}
def promote(root,evidence_run,owner_test=False):
 mutation_guard();ensure_gate();p=load_plan(root)
 if owner_test:
  assert os.environ.get('GITHUB_EVENT_NAME')=='push', 'owner-tested promotion is pinned to the reviewed push'
  assert p['planSHA256']=='53b23e422bfa8cf6d9ced1b784017df3d6ea3bfc89abfcfe14d745f52d07bf6a' and p['sourceRun']==SOURCE_RUN and p['sourceCommit']==SOURCE_SHA and p['version']==VERSION and p['tag']==TAG, 'owner test applies to the pinned 0.1.73 plan only'
  assert any(a['name']=='Cueform_0.1.73_x64-setup.exe' and a['sha256']==WINDOWS_SHA for a in p['assets'])
  evidence={'kind':'owner-reported-manual-install','sourceRun':SOURCE_RUN,'retained':['library','settings'],'notVerified':['in-app download and relaunch','keyring','playback']}
 else:evidence=runtime_gate(evidence_run)
 if owner_test:
  # GitHub's tag lookup does not resolve an unpublished draft. Read the
  # release ID recorded by the already-approved, verified staging run.
  staged=json.loads((root/'stage-result.json').read_text())
  assert type(staged['releaseId']) is int and staged['releaseId']>0
  assert staged['draft'] is True and staged['tag']==TAG and staged['planSHA256']==p['planSHA256'] and staged['sourceCommit']==SOURCE_SHA
  r=gh(f"releases/{staged['releaseId']}")
  assert r['id']==staged['releaseId'], 'staged release ID mismatch'
 else:r=candidate_release()
 assert r is not None
 verify_release(r,p)
 if gh('releases/latest')['id']==r['id']:
  legacy,modern=feeds();assert digest(legacy)==p['manifestSHA256'] and digest(modern)==p['snapshot']['modernSHA256'];return
 assert_snapshot(p)
 rollback={'previousLatestId':p['snapshot']['latestId'],'previousLegacySHA256':p['snapshot']['legacySHA256'],'candidateId':r['id'],'tag':TAG,'planSHA256':p['planSHA256'],'runtimeEvidence':evidence}
 write_json(root/'rollback.json',rollback)
 if r['draft']:
  r=gh(f"releases/{r['id']}",'PATCH',{'draft':False,'prerelease':False,'make_latest':'false'})
 assert gh('releases/latest')['id']==p['snapshot']['latestId'],'publishing individually unexpectedly changed latest'
 for a in p['assets']:assert digest(public(f'https://github.com/{REPO}/releases/download/{TAG}/'+urllib.parse.quote(a['name'])))==a['sha256']
 assert_snapshot(p)
 gh(f"releases/{r['id']}",'PATCH',{'make_latest':'true'})
 legacy,modern=feeds();assert gh('releases/latest')['id']==r['id'] and digest(legacy)==p['manifestSHA256'] and digest(modern)==p['snapshot']['modernSHA256']
 write_json(root/'cutover-result.json',{'releaseId':r['id'],'tag':TAG,'legacySHA256':digest(legacy),'modernUnchanged':True,'runtimeEvidence':evidence})
def rollback(root):
 mutation_guard();ensure_gate();p=load_plan(root);r=candidate_release();assert r and gh('releases/latest')['id'] in (r['id'],p['snapshot']['latestId']),'another release owns latest; do not overwrite it'
 _,modern_before=feeds()
 gh(f"releases/{p['snapshot']['latestId']}",'PATCH',{'make_latest':'true'})
 legacy,modern=feeds();assert digest(legacy)==p['snapshot']['legacySHA256'] and modern==modern_before
 write_json(root/'rollback-result.json',{'restoredLatestId':p['snapshot']['latestId'],'modernUnchanged':True,'candidateStillAddressable':True,'doesNotDowngradeInstalledClients':True})
if __name__=='__main__':
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('phase',choices=['prepare','stage-draft','promote','owner-tested-promote','rollback','snapshot','validate']);p.add_argument('--directory',default='promotion-bundle');p.add_argument('--runtime-run');a=p.parse_args();root=pathlib.Path(a.directory)
 if a.phase=='prepare':r=prepare(root);print(json.dumps({k:r[k] for k in ['sourceRun','sourceCommit','tag','planSHA256']}))
 elif a.phase=='snapshot':print(json.dumps(snapshot(),indent=2))
 elif a.phase=='validate':print(load_plan(root)['planSHA256'])
 elif a.phase=='stage-draft':stage(root)
 elif a.phase=='promote':assert a.runtime_run;promote(root,a.runtime_run)
 elif a.phase=='owner-tested-promote':promote(root,None,owner_test=True)
 else:rollback(root)
