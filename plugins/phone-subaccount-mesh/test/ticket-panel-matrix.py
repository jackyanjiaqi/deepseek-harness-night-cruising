from importlib.machinery import SourceFileLoader
from pathlib import Path
from tempfile import TemporaryDirectory
import json,os,sys,subprocess,re,urllib.request
from uuid import uuid4
sys.dont_write_bytecode=True
pkg=Path(__file__).resolve().parents[1];tools=SourceFileLoader('smoke',str(pkg/'test/stock-host.py')).load_module()
origin=os.environ['NC_TEST_ORIGIN']
if not os.environ.get('CHROME_BIN'):raise ValueError('Set CHROME_BIN to the browser for this isolated test')
def pack(src,d):
 return str(d/json.loads(subprocess.check_output(['npm','pack','--silent','--json','--pack-destination',str(d)],cwd=src))[0]['filename'])
with TemporaryDirectory(prefix='nc-panel-packs-') as d:
 d=Path(d);sub=pack(pkg,d);main=pack(pkg.parent/'account-mesh',d)
 for edition,binary in tools.binaries():
  with tools.profile(binary) as (profile,env,run):
   run(binary,'plugin','--profile','web','add','file:'+sub)
   for both in [False,True]:
    if both:run(binary,'plugin','--profile','web','add','file:'+main)
    patch=profile/'panel.yml'
    patch.write_text('- id: phone-subaccount-mesh\n  config: {}\n')
    with tools.host(profile,env,patch) as call:
     def api(route,data):
      status,body=call('/phone-subaccount-mesh/api/'+route,'POST',data)
      assert status==200,(route,status,body[:150])
      return json.loads(body)
     if not both:api('config',{'platformOrigin':origin})
     else:
      _,body=call('/phone-subaccount-mesh/api/state')
      for a in json.loads(body)['accounts']:api('logout',{'account':a['subId']})
     for name in ['房主','听众']:
      info={'email':uuid4().hex+'@example.invalid','password':uuid4().hex,'displayName':name}
      with urllib.request.urlopen(urllib.request.Request(origin+'/auth/email/register',data=json.dumps(info).encode(),headers={'Content-Type':'application/json'})) as r:assert r.status==201
      api('login',info)
     url=re.search(r'http://127\.0\.0\.1:\d+/\?token=[\w-]+',(profile/'host.log').read_text())[0]
     print(edition,'both' if both else 'solo',flush=True)
     subprocess.run(['node',str(pkg/'test/ticket-panel.mjs'),'both' if both else 'solo'],env=os.environ,input=url,text=True,check=True)
