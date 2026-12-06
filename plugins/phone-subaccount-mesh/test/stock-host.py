from pathlib import Path
from tempfile import TemporaryDirectory
from contextlib import contextmanager
import json,os,re,signal,ssl,subprocess,time,urllib.request,urllib.error,http.cookiejar
from contextlib import ExitStack
from uuid import uuid4
import shutil, tarfile
package=Path(__file__).resolve().parents[1]
@contextmanager
def profile(binary):
 with TemporaryDirectory(prefix='dsh-subaccount-smoke-') as tmp:
  d=Path(tmp)
  env={**os.environ,'DSH_HOME':str(d/'dsh'),'CI':'true','npm_config_ignore_scripts':'true'}
  for k in ('DSH_DISTRIBUTION','DSH_NIGHT_CRUISING','DSH_EDITION'):env.pop(k,None)
  env['DSH_TEST_BIN']=binary
  def run(*args):
   r=subprocess.run(args,env=env,cwd=d,capture_output=True,text=True)
   if r.returncode:
    err=re.sub(r'token=[A-Za-z0-9_-]+','token=[redacted]',r.stderr)
    raise RuntimeError(f'{args[:4]}: {err[-600:]}')
   return r.stdout
  run(binary,'web','--dump-config')
  yield d,env,run
@contextmanager
def host(d,env,patch):
 logfile=d/'host.log'
 cmd=[env['DSH_TEST_BIN'],'web','--patch',str(patch),'--host','127.0.0.1','--port','0','--no-open']
 with logfile.open('w') as log:
  host_env=env.copy()
  host_env.pop('NODE_EXTRA_CA_CERTS',None)
  p=subprocess.Popen(cmd,env=host_env,cwd=d,stdout=log,stderr=subprocess.STDOUT,start_new_session=True)
  try:
   for i in range(180):
    text=logfile.read_text()
    url=re.search(r'http://(?:127\.0\.0\.1|localhost):\d+/\?token=[A-Za-z0-9_-]+',text)
    if url:break
    if p.poll() is not None:raise RuntimeError(re.sub(r'token=[\w-]+','token=[redacted]',text)[-1200:])
    time.sleep(.25)
   assert url,'missing stock DSH launch URL'
   jar=http.cookiejar.CookieJar()
   opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),urllib.request.HTTPCookieProcessor(jar))
   with opener.open(url[0],timeout=5) as res:res.read(256)
   origin=url[0].split('/?')[0]
   def call(path,method='GET',data=None,authenticated=True):
    req=urllib.request.Request(origin+path,method=method,data=None if data is None else json.dumps(data).encode(),headers={'Accept':'application/json','Content-Type':'application/json','Origin':origin})
    try:
     client=opener if authenticated else urllib.request.build_opener(urllib.request.ProxyHandler({}))
     with client.open(req,timeout=20) as res:return res.status,res.read()
    except urllib.error.HTTPError as e:return e.code,e.read()
   yield call
  finally:
   if p.poll() is None:
    os.killpg(p.pid,signal.SIGTERM)
    try:p.wait(timeout=5)
    except subprocess.TimeoutExpired:os.killpg(p.pid,signal.SIGKILL);p.wait()

def check_browser(directory, edition, coexist, relay_only=False, resume=False):
 if not os.environ.get('CHROME_BIN'):
  return
 launch=re.search(r'http://(?:127\.0\.0\.1|localhost):\d+/\?token=[A-Za-z0-9_-]+',(directory/'host.log').read_text())[0]
 subprocess.run(['node',str(package/'test/settings-page.mjs'),edition,'both' if coexist else 'solo','relay' if relay_only else 'rtc','resume' if resume else ''],
                input=launch,text=True,check=True)

def binaries():
 stock=os.environ.get('DSH_STOCK_BIN')
 community=os.environ.get('DSH_COMMUNITY_BIN')
 if not stock and not community:
  return [('local',shutil.which('dsh'))]*2
 if not stock or not community:
  raise ValueError('Set both DSH_STOCK_BIN and DSH_COMMUNITY_BIN for the host matrix')
 stock,community=(Path(value).expanduser().resolve(strict=True) for value in (stock,community))
 if stock.samefile(community):
  raise ValueError('The stock and community launchers must be distinct')
 return [('stock',str(stock)),('community',str(community))]

def exercise():
 origin=os.environ['NC_TEST_ORIGIN']
 pin=os.environ['NC_TEST_PUBLIC_KEY']
 editions=binaries()
 auth=[]
 with ExitStack() as stack:
  archive_dir=Path(stack.enter_context(TemporaryDirectory(prefix='subaccount-package-')))
  package_info=json.loads(subprocess.check_output(['npm','pack','--json','--pack-destination',str(archive_dir)],cwd=package))[0]
  archive=archive_dir/package_info['filename']
  settings={'platformOrigin':origin,'registrationPublicKey':pin,'tlsCertificate':Path(os.environ['NC_TEST_CA_FILE']).read_text()}
  sub_config='- id: phone-subaccount-mesh\n  config: '+json.dumps(settings)+'\n'
  for (edition,binary),label in zip(editions,('房主','玩家')):
   d,env,run=stack.enter_context(profile(binary))
   # Real, persisted DSH data; the transcript spans multiple encrypted frames.
   fixture=Path(env['DSH_HOME'])/'sessions'/'_no-cwd'/'workspace-test'
   fixture.mkdir(parents=True)
   text='workspace-read-'+'文'*16000
   rows=[dict(type='session',version=3,id='workspace-test',createdAt=1,isSeeded=False,delegationDepth=0),
         dict(type='user/message',seq=0,time=2,surfaceOp='append',data=dict(id='test',role='user',source=dict(kind='user'),content=[dict(type='text',text=text)])),
         dict(type='session/title',seq=1,time=3,data=dict(title='Shared workspace test',source=dict(kind='fallback'),messageSeqs=[0]))]
   lines=[(json.dumps(row,ensure_ascii=False)+'\n').encode() for row in rows]
   compress=lambda data:subprocess.check_output(['node','--input-type=module','-e',
    "import {readFileSync} from 'node:fs';import {zstdCompressSync} from 'node:zlib';process.stdout.write(zstdCompressSync(readFileSync(0)))"],input=data)
   (fixture/'session.v3.jsonl.zstd').write_bytes(compress(lines[0])+compress(b''.join(lines[1:])))
   run(binary,'plugin','--profile','web','add','file:'+str(archive))
   patch=d/'patch.yml'
   patch.write_text('- id: phone-subaccount-mesh\n  config: {}\n')
   config=run(binary,'web','--patch',str(patch),'--dump-config')
   assert 'dsh-phone-subaccount-mesh' in config and 'dsh-account-mesh' not in config
   with host(d,env,patch) as fresh:
    route='/phone-subaccount-mesh/api/config'
    assert json.loads(fresh(route)[1])['revision'] is None
    assert fresh(route,'POST',settings,authenticated=False)[0] in (401,403)
    if os.environ.get('CHROME_BIN'):
     check_browser(d,edition,False)
    else:
     assert fresh(route,'POST',settings)[0]==200
   call=stack.enter_context(host(d,env,patch))
   assert json.loads(call(route)[1])['registrationPublicKey']==pin
   print('PASS',edition,'settings survive restarting a host with empty launch configuration',flush=True)
   base='/phone-subaccount-mesh'
   assert call(base+'/api/state',authenticated=False)[0] in (401,403)
   assert '子账号网络'.encode() in call(base+'/')[1]
   def api(route, data=None, status=200,call=call):
    result,body=call(base+'/api/'+route,'GET' if data is None else 'POST',data)
    assert result==status,(route,result,body[:180])
    return json.loads(body)
   email=uuid4().hex+'@example.test'
   password=uuid4().hex
   signup={'email':email,'password':password,'displayName':label}
   req=urllib.request.Request(origin+'/auth/email/register',data=json.dumps(signup).encode(),headers={'Content-Type':'application/json'})
   with urllib.request.urlopen(req,context=ssl.create_default_context(cafile=os.environ.get("NC_TEST_CA_FILE"))) as res: assert res.status==201
   identity=api('login',{'email':email,'password':password,'deviceName':label})
   assert identity['displayName']==label
   auth.append((api,identity,{'email':email,'password':password}))
  (a,A,_),(b,B,cred)=auth
  def contact(api,account,other,action):return api('contacts',dict(account=account['subId'],subId=other['subId'],action=action))
  outbound={'account':A['subId'],'peerId':B['peerId'],'text':'relay-'+uuid4().hex}
  assert a('peers?account='+A['subId'])['peers']==[]
  a('send',outbound,403)
  contact(a,A,B,'invite')
  a('send',outbound,403)
  contact(b,B,A,'accept')
  def wait_for(fn):
   for _ in range(80):
    if fn():return
    time.sleep(.1)
   raise AssertionError('timed out waiting for peer state')
  def delivered(receiver,receipt,text):
   return any(m['text']==text and m['id']==receipt['id'] and m['transport']==receipt['transport'] for m in receiver('state')['accounts'][0]['inbox'])
  r=a('send',{**outbound,'transport':'relay'})
  assert r['transport']=='relay'
  wait_for(lambda:delivered(b,r,outbound['text']))
  print('PASS two independently installed subaccount-only hosts, owner-only page, consent, encrypted relay receipt.',flush=True)
  assert A['webRTC'] and B['webRTC'],'native RTC missing from installed package'
  a('connect',{'account':A['subId'],'peerId':B['peerId']})
  wait_for(lambda:B['peerId'] in a('state')['accounts'][0]['directPeers'])
  msg='direct-'+uuid4().hex
  r=a('send',{**outbound,'text':msg})
  assert r['transport']=='webrtc'
  wait_for(lambda:delivered(b,r,msg))
  contact(b,B,A,'remove')
  a('send',outbound,403)
  b('logout',{'account':B['subId']})
  assert not b('state')['accounts']
  assert b('login',cred)['peerId']==B['peerId']
  print('PASS direct WebRTC receipt, removed contact denied, logout and same-device relogin.',flush=True)

  control=os.environ.get('NC_TEST_COEXISTENCE_PLUGIN')
  if control:
   primary_info=json.loads(subprocess.check_output(['npm','pack','--json','--pack-destination',str(archive_dir)],cwd=control))[0]
   primary_package='file:'+str(archive_dir/primary_info['filename'])
  for index,(edition,binary) in enumerate(editions if control else []):
   d,env,run=stack.enter_context(profile(binary))
   sub_package='file:'+str(archive)
   if index==1:
    # Materialize the same published package with its optional native addon omitted.
    with tarfile.open(archive) as tar:
     tar.extractall(d)
    relay_package=d/'package'
    run('npm','install','--prefix',str(relay_package),'--omit=optional','--ignore-scripts','--no-audit','--no-fund')
    sub_package='link:'+str(relay_package)
   order=(primary_package,sub_package) if index==0 else (sub_package,primary_package)
   for locator in order:
    run(binary,'plugin','--profile','web','add',locator)
   patch=d/'patch.yml'
   # A v2 trust entry from a mobile client has a key-derived id, but no type.
   key=json.loads(subprocess.check_output(['node','--input-type=module','-e',"""
import {generateKeyPairSync,createHash} from 'node:crypto';
const {publicKey}=generateKeyPairSync('ed25519');
const fingerprint=createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('base64url').slice(0,22);
console.log(JSON.stringify({deviceId:'phone-'+fingerprint,name:'Legacy mobile fixture',fingerprint,
  via:'manual',publicKey:publicKey.export({type:'spki',format:'pem'})}));
"""]))
   trust_dir=Path(env['DSH_HOME'])/'account-mesh'
   trust_dir.mkdir(parents=True,exist_ok=True)
   (trust_dir/'peers.json').write_text(json.dumps({'version':2,'peers':[key]}))
   patch.write_text('- id: account-mesh\n  config:\n    tailscaleProbe: false\n    vaultEnabled: false\n'+sub_config)
   with host(d,env,patch) as co:
    sender,first,login_credentials=auth[1-index]
    def primary():
     status,data=co('/account-mesh/api/state')
     assert status==200
     return json.loads(data)
    isolated=Path(env['DSH_HOME'])
    def trust():
     file=isolated/'account-mesh'/'peers.json'
     return file.read_bytes() if file.exists() else None
    initial=trust()
    assert 'peers' in primary()
    status,login=co('/phone-subaccount-mesh/api/login','POST',login_credentials)
    assert status==200,(status,login[:120])
    second=json.loads(login)
    assert second['subId']==first['subId'] and second['peerId']!=first['peerId']
    status,payload=co('/account-mesh/api/tree')
    assert status==200
    tree=json.loads(payload)
    same=[p for p in tree['peers'] if p.get('source')=='subaccount' and p.get('online')]
    assert len(same)==1 and same[0]['readable'] and 'error' not in same[0],same
    status,payload=co('/account-mesh/api/peers')
    assert status==200 and same[0]['deviceId'] in [p['deviceId'] for p in json.loads(payload)['peers']]
    node=same[0]
    assert any(s['id']=='workspace-test' for w in node['workspaces'] for s in w['sessions']),node['workspaces']
    query='?peer='+node['deviceId']+'&sessionId=workspace-test'
    status,payload=co('/account-mesh/api/transcript'+query)
    assert status==200 and json.loads(payload)['items'][0]['text']==text,(status,payload[:550])
    status,payload=co('/account-mesh/api/fetch','POST',{'peer':node['deviceId'],'sessionId':'workspace-test'})
    assert status==200 and json.loads(payload)['items'][0]['text']==text
    sender('device-trust',{'account':first['subId'],'devicePub':second['peerId'].split('/')[-1],'trusted':False})
    assert co('/account-mesh/api/transcript'+query)[0]!=200
    assert node['deviceId'] not in [p['deviceId'] for p in json.loads(co('/account-mesh/api/tree')[1])['peers']]
    sender('device-trust',{'account':first['subId'],'devicePub':second['peerId'].split('/')[-1],'trusted':True})
    print('PASS co-installed workspace reads a standalone host catalog over the subaccount connection.',flush=True)
    assert second['webRTC']==(index==0),(edition,second['webRTC'])
    offer={'account':first['subId'],'grantId':uuid4().hex,'roomId':'compat','holderSubId':auth[index][1]['subId'],
           'label':'compat','notBefore':int(time.time()),'notAfter':int(time.time())+3600,
           'buildDigest':'1'*64,'manifestDigest':'2'*64}
    base='/phone-subaccount-mesh/api/'
    account_state=json.loads(co(base+'state')[1])['accounts']
    current=next(a['room'] for a in account_state if a['subId']==first['subId'])
    if not current:
     status,pub=co(base+'room-open','POST',{'account':first['subId'],'roomId':'compat'})
     assert status==200
     current=json.loads(pub)
    offer.update({key:current[key] for key in ('activityId','epoch','roomId','buildDigest','manifestDigest')})
    offer['devicePub']=first['peerId'].split('/')[-1]
    status,body=co('/phone-subaccount-mesh/api/pretest-offers','POST',offer)
    assert status==200 and json.loads(body)['offerId']==offer['grantId'],(status,body[:250])
    visible=sender('peers?account='+first['subId'])['peers']
    assert any(p['peerId']==second['peerId'] and p['webRTC']==second['webRTC'] for p in visible)
    if index==1:
     refused=sender('connect',{'account':first['subId'],'peerId':second['peerId']},503)
     assert refused['code']=='webrtc-unavailable'
    if second['webRTC']:
     wait_for(lambda:second['peerId'] in sender('state')['accounts'][0]['directPeers'])
    marker='independent-'+uuid4().hex
    sent=sender('send',{'account':first['subId'],'peerId':second['peerId'],'text':marker})
    assert sent['transport']==('webrtc' if second['webRTC'] else 'relay')
    def reached():
     s,payload=co('/phone-subaccount-mesh/api/state')
     return s==200 and any(m['id']==sent['id'] for account in json.loads(payload)['accounts'] for m in account['inbox'])
    try:wait_for(reached)
    except AssertionError:
     status,body=co('/phone-subaccount-mesh/api/state')
     state=json.loads(body)
     print('coexistence status',status,'accounts',[(x['displayName'],x['online'],len(x['inbox'])) for x in state.get('accounts',[])],
           'pending',len(state.get('pendingAccounts',[])),'session notice',state.get('sessionNotice'),flush=True)
     raise
    state=json.dumps(primary())
    assert first['subId'] not in state and marker not in state and trust()==initial
    assert (isolated/'phone-subaccount-mesh'/'platforms').is_dir()
    assert not (isolated/'account-mesh'/'accounts'/first['domainId']).exists()
    print(f'PASS {edition} coexistence (RTC={second["webRTC"]}), message receipt and primary trust isolation.',flush=True)
    # Editing host settings in the browser can reload Cordis plugins and end this mesh session.
    check_browser(d,edition,True,relay_only=index==1)

   run(binary,'plugin','--profile','web','remove','dsh-account-mesh')
   patch.write_text(sub_config)
   config=run(binary,'web','--patch',str(patch),'--dump-config')
   assert 'dsh-phone-subaccount-mesh' in config and 'dsh-account-mesh' not in config
   with host(d,env,patch) as solo:
    wait_for(lambda:json.loads(solo('/phone-subaccount-mesh/api/state')[1])['accounts'])
    status,payload=solo('/phone-subaccount-mesh/api/state')
    saved=json.loads(payload)['accounts'][0]
    assert status==200 and saved['remembered'] and not saved['online'] and saved['peerId']==second['peerId']
    assert saved['expiresAt']>=second['expiresAt'] and saved['displayName']==second['displayName']
    if os.environ.get('CHROME_BIN'):
     check_browser(d,edition,False,relay_only=index==1,resume=True)
    else:
     status,reply=solo('/phone-subaccount-mesh/api/reconnect','POST',{'account':saved['subId']})
     assert status==200 and json.loads(reply)['online']
    print('PASS restarted DSH remembered the account offline; server refreshed the login and manual reconnect used the original device.',flush=True)
    receipt=sender('send',{'account':first['subId'],'peerId':second['peerId'],'text':'after-remove'})
    def received_after_removal():
     _,payload=solo('/phone-subaccount-mesh/api/state')
     return any(m['id']==receipt['id'] for m in json.loads(payload)['accounts'][0]['inbox'])
    wait_for(received_after_removal)
    print(f'PASS {edition} primary plugin removed, subaccount device retained and message received.',flush=True)


if __name__=='__main__':exercise()
