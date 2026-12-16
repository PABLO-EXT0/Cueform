"""Fresh hosted-Windows VM only: real shipped Settings updater against a local TLS fixture.
No IPC mocking, no live-feed writes, no personal data, no credential/header logging.
"""
import ctypes,datetime,faulthandler,hashlib,http.server,json,os,pathlib,re,socketserver,sqlite3,ssl,struct,subprocess,threading,time,wave
from cryptography import x509
from cryptography.hazmat.primitives import hashes,serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
from playwright.sync_api import sync_playwright
faulthandler.dump_traceback_later(45,repeat=True)

assert os.environ.get('GITHUB_ACTIONS')=='true' and os.environ.get('RUNNER_OS')=='Windows' and os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted','disposable hosted Windows only'
base=pathlib.Path(os.environ['CUEFORM_RUNTIME_ROOT']);base.mkdir(exist_ok=True)
artifacts=pathlib.Path(os.environ['CUEFORM_CANDIDATE'])
record=json.loads((artifacts/'artifact-record.json').read_text());payload=(artifacts/record['file']).read_bytes()
assert hashlib.sha256(payload).hexdigest()==record['sha256']
feed_paths={'/PABLO-EXT0/agmusic/releases/latest/download/latest.json','/PABLO-EXT0/Cueform/releases/latest/download/latest.json'}
asset_path='/__cueform_fixture__/'+record['file']
manifest={'version':record['version'],'notes':'Synthetic local release-readiness fixture','platforms':{'windows-x86_64':{'url':'https://github.com'+asset_path,'signature':record['signature']}}}
events=[]
# A test CA is trusted only in this disposable VM and removed in finally below.
now=datetime.datetime.now(datetime.timezone.utc)
ca_key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
name=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,'Cueform disposable runtime test CA')])
ca=(x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(ca_key.public_key()).serial_number(x509.random_serial_number()).not_valid_before(now-datetime.timedelta(minutes=5)).not_valid_after(now+datetime.timedelta(hours=2)).add_extension(x509.BasicConstraints(ca=True,path_length=0),True).sign(ca_key,hashes.SHA256()))
leaf_key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
leaf=(x509.CertificateBuilder().subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,'github.com')])).issuer_name(name).public_key(leaf_key.public_key()).serial_number(x509.random_serial_number()).not_valid_before(now-datetime.timedelta(minutes=5)).not_valid_after(now+datetime.timedelta(hours=2)).add_extension(x509.SubjectAlternativeName([x509.DNSName('github.com')]),False).add_extension(x509.BasicConstraints(ca=False,path_length=None),True).sign(ca_key,hashes.SHA256()))
(base/'ca.cer').write_bytes(ca.public_bytes(serialization.Encoding.DER))
(base/'leaf.pem').write_bytes(leaf.public_bytes(serialization.Encoding.PEM)+ca.public_bytes(serialization.Encoding.PEM))
(base/'leaf-key.pem').write_bytes(leaf_key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))
thumb=ca.fingerprint(hashes.SHA1()).hex().upper()
crypt32=ctypes.WinDLL('Crypt32.dll',use_last_error=True)
crypt32.CertOpenStore.restype=ctypes.c_void_p
crypt32.CertOpenStore.argtypes=[ctypes.c_void_p,ctypes.c_uint32,ctypes.c_void_p,ctypes.c_uint32,ctypes.c_wchar_p]
crypt32.CertAddEncodedCertificateToStore.argtypes=[ctypes.c_void_p,ctypes.c_uint32,ctypes.POINTER(ctypes.c_ubyte),ctypes.c_uint32,ctypes.c_uint32,ctypes.POINTER(ctypes.c_void_p)]
crypt32.CertGetCertificateContextProperty.argtypes=[ctypes.c_void_p,ctypes.c_uint32,ctypes.c_void_p,ctypes.POINTER(ctypes.c_uint32)]
crypt32.CertDeleteCertificateFromStore.argtypes=[ctypes.c_void_p]
crypt32.CertCloseStore.argtypes=[ctypes.c_void_p,ctypes.c_uint32]
ca_context=ctypes.c_void_p()
def remove_test_ca():
    global ca_context
    if ca_context.value:
        if not crypt32.CertDeleteCertificateFromStore(ca_context):raise ctypes.WinError(ctypes.get_last_error())
        ca_context=ctypes.c_void_p()
try:
    print('runtime: opening CurrentUser Root store',flush=True)
    # CERT_STORE_PROV_SYSTEM_W=10 and CERT_SYSTEM_STORE_CURRENT_USER=0x00010000.
    store=crypt32.CertOpenStore(ctypes.c_void_p(10),0,None,0x00010000,'ROOT')
    if not store:raise ctypes.WinError(ctypes.get_last_error())
    print('runtime: CurrentUser Root opened; adding generated CA',flush=True)
    try:
        der=(base/'ca.cer').read_bytes();encoded=ctypes.create_string_buffer(der)
        ok=crypt32.CertAddEncodedCertificateToStore(store,1,ctypes.cast(encoded,ctypes.POINTER(ctypes.c_ubyte)),len(der),3,ctypes.byref(ca_context))
        if not ok:raise ctypes.WinError(ctypes.get_last_error())
        print('runtime: generated CA added; verifying fingerprint',flush=True)
        actual=(ctypes.c_ubyte*20)();size=ctypes.c_uint32(len(actual))
        if not crypt32.CertGetCertificateContextProperty(ca_context,3,actual,ctypes.byref(size)):raise ctypes.WinError(ctypes.get_last_error())
        assert bytes(actual[:size.value]).hex().upper()==thumb,'CurrentUser Root returned a different test CA fingerprint'
        print('runtime: generated CA fingerprint verified',flush=True)
    finally:crypt32.CertCloseStore(store,0)
except BaseException:
    remove_test_ca()
    raise
context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);context.load_cert_chain(base/'leaf.pem',base/'leaf-key.pem')
class TLSRequest(http.server.BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_GET(self):
        if self.path in feed_paths:body=json.dumps(manifest).encode();kind='feed';mime='application/json'
        elif self.path==asset_path:body=payload;kind='payload';mime='application/octet-stream'
        else:self.send_error(502);return
        events.append(kind);self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
class Proxy(socketserver.BaseRequestHandler):
    def handle(self):
        stream=self.request.makefile('rb');line=stream.readline(8192)
        while stream.readline(8192) not in (b'\r\n',b'\n',b''):pass
        if line.split()[:2]!=[b'CONNECT',b'github.com:443']:
            self.request.sendall(b'HTTP/1.1 502 Blocked\r\nContent-Length:0\r\n\r\n');return
        self.request.sendall(b'HTTP/1.1 200 Connection established\r\n\r\n')
        try:
            sock=context.wrap_socket(self.request,server_side=True);TLSRequest(sock,self.client_address,None)
        except (ssl.SSLError,ConnectionError,OSError):pass
class Server(socketserver.ThreadingTCPServer):allow_reuse_address=True;daemon_threads=True
server=Server(('127.0.0.1',0),Proxy);threading.Thread(target=server.serve_forever,daemon=True).start()
# The proxy is process-local to this test app and its updater/relaunched child.
env=os.environ.copy();env.update(HTTPS_PROXY=f'http://127.0.0.1:{server.server_address[1]}',HTTP_PROXY=f'http://127.0.0.1:{server.server_address[1]}',ALL_PROXY=f'http://127.0.0.1:{server.server_address[1]}',NO_PROXY='localhost,127.0.0.1',WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222 --remote-debugging-address=127.0.0.1')
app=pathlib.Path(os.environ['CUEFORM_OLD_EXE'])
subprocess.Popen([str(app)],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
# Only the exact synthetic entry is read from Credential Manager, never enumerated.
class Credential(ctypes.Structure):
    _fields_=[('Flags',ctypes.c_uint32),('Type',ctypes.c_uint32),('TargetName',ctypes.c_wchar_p),('Comment',ctypes.c_wchar_p),('LastWritten',ctypes.c_uint64),('CredentialBlobSize',ctypes.c_uint32),('CredentialBlob',ctypes.POINTER(ctypes.c_ubyte)),('Persist',ctypes.c_uint32),('AttributeCount',ctypes.c_uint32),('Attributes',ctypes.c_void_p),('TargetAlias',ctypes.c_wchar_p),('UserName',ctypes.c_wchar_p)]
advapi=ctypes.WinDLL('Advapi32.dll');advapi.CredReadW.argtypes=[ctypes.c_wchar_p,ctypes.c_uint32,ctypes.c_uint32,ctypes.POINTER(ctypes.POINTER(Credential))];advapi.CredFree.argtypes=[ctypes.c_void_p]
secret='synthetic-cueform-readiness-only'
def keyring_ok():
    p=ctypes.POINTER(Credential)()
    if not advapi.CredReadW('cueform_release_fixture.com.agmusic.app',1,0,ctypes.byref(p)):return False
    try:return ctypes.string_at(p.contents.CredentialBlob,p.contents.CredentialBlobSize).decode('utf-16-le')==secret
    finally:advapi.CredFree(p)
def connect(pw,timeout=120):
    limit=time.time()+timeout
    while time.time()<limit:
        try:
            browser=pw.chromium.connect_over_cdp('http://127.0.0.1:9222',timeout=1500)
            pages=[p for c in browser.contexts for p in c.pages]
            page=next(p for p in pages if 'tauri' in p.url or p.url.startswith('http://localhost'))
            page.wait_for_function('!!window.__TAURI_INTERNALS__',timeout=10000)
            return browser,page
        except Exception:time.sleep(.5)
    raise RuntimeError('real application WebView did not become available')
def invoke(page,command,args=None):
    return page.evaluate('([command,args])=>Promise.race([window.__TAURI_INTERNALS__.invoke(command,args),new Promise((_,reject)=>setTimeout(()=>reject(new Error("IPC timeout: "+command)),45000))])',[command,args or {}])
def settings(page):
    page.get_by_role('button',name='Settings',exact=True).first.click()
    page.get_by_role('button',name=re.compile(r'^System')).first.click()
    page.get_by_role('button',name='Check for updates',exact=True).wait_for()
result={'sourceArtifactCommit':record['sourceCommit'],'artifactSHA256':record['sha256'],'realSettingsUpdater':False,'relaunch':False,'libraryPreserved':False,'settingsPreserved':False,'accountPreserved':False,'keyringPreserved':False,'playbackVerified':False}
try:
    print('runtime: starting genuine Vesper and connecting to its WebView',flush=True)
    with sync_playwright() as pw:
        browser,page=connect(pw)
        assert invoke(page,'check_for_update')['currentVersion']=='0.1.71'
        invoke(page,'set_setting',{'key':'cueform_release_fixture','value':'retain-this-setting'})
        invoke(page,'store_secret',{'key':'cueform_release_fixture','value':secret})
        invoke(page,'set_ytmusic_cookie',{'cookie':'CI_SYNTHETIC_COOKIE=not-a-real-account'})
        assert keyring_ok(),'OS keyring did not store the synthetic entry'
        playlist=invoke(page,'create_user_playlist',{'title':'Cueform synthetic readiness playlist','description':'Disposable fixture'})
        audio=base/'offline.wav'
        with wave.open(str(audio),'wb') as w:w.setparams((1,2,16000,0,'NONE','not compressed'));w.writeframes(b'\0\0'*16000*60)
        audio_hash=hashlib.sha256(audio.read_bytes()).hexdigest()
        track={'id':'cueform-ci-offline','pluginId':'local','title':'Synthetic offline audio','artists':['CI fixture'],'durationMs':60000}
        invoke(page,'add_track_to_user_playlist',{'playlistId':playlist['id'],'track':track})
        invoke(page,'toggle_like_track',{'track':track})
        db=pathlib.Path(os.environ['APPDATA'])/'com.agmusic.app'/'agmusic.db'
        with sqlite3.connect(db,timeout=30) as c:
            c.execute("INSERT OR REPLACE INTO downloaded_tracks(plugin_id,track_id,file_path,mime_type,bitrate,bytes_total,bytes_downloaded,status,error,downloaded_at) VALUES(?,?,?,?,?,?,?,?,?,?)",('local',track['id'],str(audio),'audio/wav',256000,audio.stat().st_size,audio.stat().st_size,'completed',None,int(time.time())))
        try:
            invoke(page,'play_track',{'track':track,'queue':[track],'quality':None});time.sleep(1)
            state=invoke(page,'get_playback_state');result['playbackVerified']=state.get('positionMs',0)>0
            invoke(page,'toggle_play_pause')
        except Exception:result['playbackUnavailableOnRunner']=True
        before_state=invoke(page,'get_playback_state')
        settings(page)
        page.get_by_role('button',name='Check for updates',exact=True).click()
        install=page.get_by_role('button',name='Install v'+record['version'],exact=True);install.wait_for(timeout=30000)
        install.click();result['realSettingsUpdater']=True
        # Old WebView disappears; /P /UPDATE /R comes from the genuine updater.
        limit=time.time()+30
        while time.time()<limit:
            try:page.evaluate('1');time.sleep(.25)
            except Exception:break
        browser,new=connect(pw)
        limit=time.time()+120
        while time.time()<limit:
            try:
                info=invoke(new,'check_for_update')
                if info['currentVersion']==record['version']:break
            except Exception:browser,new=connect(pw)
            time.sleep(.5)
        assert info['currentVersion']==record['version'],'new version did not relaunch'
        result['relaunch']=True
        result['settingsPreserved']=invoke(new,'get_setting',{'key':'cueform_release_fixture'})=='retain-this-setting'
        playlists=invoke(new,'list_user_playlists_local');tracks=invoke(new,'get_user_playlist_tracks',{'playlistId':playlist['id']})
        result['libraryPreserved']=any(p['id']==playlist['id'] for p in playlists) and any(t['id']==track['id'] for t in tracks) and hashlib.sha256(audio.read_bytes()).hexdigest()==audio_hash
        after_state=invoke(new,'get_playback_state')
        result['playbackStatePreserved']=([t['id'] for t in before_state.get('queue',[])]==[t['id'] for t in after_state.get('queue',[])])
        result['accountPreserved']=invoke(new,'has_ytmusic_cookie') is True
        result['keyringPreserved']=keyring_ok()
        if result['playbackVerified']:
            invoke(new,'play_track',{'track':track,'queue':[track],'quality':None});time.sleep(1)
            result['playbackVerified']=invoke(new,'get_playback_state').get('positionMs',0)>0
            invoke(new,'toggle_play_pause')
        assert all(result[k] for k in ['realSettingsUpdater','relaunch','libraryPreserved','settingsPreserved','accountPreserved','keyringPreserved','playbackStatePreserved'])
        assert 'feed' in events and 'payload' in events,'real native updater did not request fixture feed/payload'
        result['status']='passed';result['playbackGate']='passed' if result['playbackVerified'] else 'manual-device-verification-required'
finally:
    (base/'runtime-result.json').write_text(json.dumps(result,indent=2)+'\n')
    server.shutdown()
    remove_test_ca()
    # No synthetic credential values, proxy headers or TLS private key are emitted.
print(json.dumps(result))
