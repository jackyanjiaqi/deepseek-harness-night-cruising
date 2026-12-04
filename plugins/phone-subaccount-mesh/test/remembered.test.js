import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {generateKeyPairSync,randomBytes} from 'node:crypto'
import {mkdtempSync,rmSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {setTimeout as wait} from 'node:timers/promises'
import {Runtime} from '../index.js'
import {digest,encodedKey} from '../src/identity.js'

test('restart exchanges the saved refresh token before restoring each account, without connecting the mesh',async t=>{
  const home=mkdtempSync(path.join(tmpdir(),'dsh-restore-')), previous=process.env.DSH_HOME
  process.env.DSH_HOME=home
  const profiles=new Map(),calls=[]
  let available=false
  const server=createServer((req,res)=>{
    calls.push(req.url)
    const profile=profiles.get(req.headers.authorization)
    const status=!profile?401:!available?503:200
    res.writeHead(status,{'Content-Type':'application/json'})
    res.end(JSON.stringify(status===200?profile:{code:status===401?'unauthenticated':'unavailable'}))
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  let app
  t.after(async()=>{
    app?.dispose();server.closeAllConnections();await new Promise(r=>server.close(r))
    if(previous===undefined)delete process.env.DSH_HOME;else process.env.DSH_HOME=previous
    rmSync(home,{recursive:true,force:true})
  })
  app=new Runtime()
  app.saveSite({platformOrigin:'http://127.0.0.1:'+server.address().port,registrationPublicKey:encodedKey(generateKeyPairSync('ed25519').publicKey)})
  function save(subId){
    const {privateKey,publicKey}=generateKeyPairSync('ed25519')
    const id={subId,displayName:'玩家',domainId:'domain',devicePub:digest(publicKey.export({format:'der',type:'spki'})).slice(0,22),
      token:'expired-access',refreshToken:'refresh-'+randomBytes(32).toString('hex'),privateKey,refreshExpiresAt:Date.now()+100000}
    const csrfToken=randomBytes(24).toString('base64url')
    app.config.sessions.save(app.config,id,csrfToken)
    return {...id,csrfToken}
  }
  const good=save('sa_good');save('sa_denied')
  const sessionExpiresAt=Date.now()+30000
  const newAccess='v1.'+sessionExpiresAt+'.'+randomBytes(32).toString('base64url')
  profiles.set('Bearer '+good.refreshToken,{subId:good.subId,domainId:good.domainId,devicePub:good.devicePub,
    csrfToken:good.csrfToken,token:newAccess,sessionExpiresAt})
  app.dispose();app=new Runtime()
  assert.equal(app.clients.size,0)
  for(let n=0;n<100 && app.pending.size;n++)await wait(20)
  assert.equal(app.pending.size,0)
  assert.deepEqual([...app.unverified.keys()],[good.subId])
  assert.equal(app.clients.size,0)
  assert.match(app.sessionNotice,/失效/)
  available=true
  await app.route('POST','/api/refresh',null,{account:good.subId})
  const state=await app.route('GET','/api/state',new URLSearchParams(),{})
  assert.deepEqual(state.accounts.map(a=>[a.subId,a.online,a.expiresAt]),[[good.subId,false,sessionExpiresAt]])
  assert.equal(app.clients.get(good.subId).id.token,newAccess)
  assert(!JSON.stringify(state).includes(good.refreshToken))
  assert.deepEqual(calls,['/auth/refresh','/auth/refresh','/auth/refresh'])
  assert.equal(statSync(path.join(app.config.dataDir,'remembered.sqlite')).mode & 0o777,0o600)
  assert.equal(app.config.sessions.list()[0].token,undefined)
  await app.route('POST','/api/logout',null,{account:good.subId})
  assert.equal(app.config.sessions.list().length,0)
})
