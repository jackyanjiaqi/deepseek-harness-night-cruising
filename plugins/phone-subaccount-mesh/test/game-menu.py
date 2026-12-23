from importlib.machinery import SourceFileLoader
from pathlib import Path
from tempfile import TemporaryDirectory
import json,os,sys,subprocess,re
sys.dont_write_bytecode=True
from uuid import uuid4
import socket,urllib.request
pkg=Path(__file__).resolve().parents[1]
tools=SourceFileLoader('smoke',str(pkg/'test/stock-host.py')).load_module()
binary=os.environ['DSH_COMMUNITY_BIN']
examples=os.environ.get('DSH_TEST_GAME_EXAMPLES')
star=Path(examples)/'star' if examples else pkg/'examples/star'
beacon=Path(examples)/'beacon' if examples else pkg/'sdk'
star_only=os.environ.get('DSH_TEST_STAR_ONLY')=='1'
entries=[star/'package.json',star/'server.mjs']
if not star_only:entries.extend([beacon/'nc-room.cjs',beacon/'nc-room.json'])
for entry in entries:
 if not entry.is_file():raise FileNotFoundError(entry)
print('Testing workspace files:',*entries,flush=True)
with tools.profile(binary) as (profile,env,run):
 for source in [pkg.parent/'nc-workspace-fs',pkg]:
  archive=json.loads(subprocess.check_output(['npm','pack','--silent','--json','--pack-destination',str(profile)],cwd=source))[0]['filename']
  run(binary,'plugin','--profile','web','add','file:'+str(profile/archive))
  patch=profile/'menu.yml'
  patch.write_text('- id: nc-workspace-fs\n  config: {}\n'+('- id: phone-subaccount-mesh\n  config: {}\n' if source==pkg else ''))
  with tools.host(profile,env,patch) as call:
   with socket.socket() as s:
    s.bind(('127.0.0.1',0))
    os.environ['TEST_GAME_PORT']=str(s.getsockname()[1])
   if source==pkg:
    origin=os.environ['NC_TEST_ORIGIN']
    info={'email':uuid4().hex+'@example.invalid','password':uuid4().hex,'displayName':'房主'}
    with urllib.request.urlopen(urllib.request.Request(origin+'/auth/email/register',data=json.dumps(info).encode(),headers={'Content-Type':'application/json'})) as r:assert r.status==201
    for action,body in [('config',{'platformOrigin':origin}),('login',info)]:
     status,_=call('/phone-subaccount-mesh/api/'+action,'POST',body)
     assert status==200
   url=re.search(r'http://127\.0\.0\.1:\d+/\?token=[\w-]+',(profile/'host.log').read_text())[0]
   subprocess.run(['node',str(Path(__file__).with_name('game-menu.mjs')),str(star),'both' if source==pkg else 'solo'],env=os.environ,input=url,text=True,check=True)
   if source==pkg and not star_only:
    # A new browser session with exactly the directory a tester is directed to open.
    subprocess.run(['node',str(Path(__file__).with_name('game-menu.mjs')),str(beacon),'engine'],env=os.environ,input=url,text=True,check=True)
