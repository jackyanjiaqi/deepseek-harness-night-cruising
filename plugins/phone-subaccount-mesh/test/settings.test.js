import assert from 'node:assert/strict'
import {generateKeyPairSync} from 'node:crypto'
import {existsSync, mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {test} from 'node:test'
import {createServer} from 'node:http'
import {Runtime} from '../index.js'
import {siteSettings} from '../src/settings.js'

test('site configuration starts empty, changes atomically, and survives host restart', t => {
  const home=mkdtempSync(path.join(tmpdir(),'subaccount-settings-'))
  const previous=process.env.DSH_HOME
  process.env.DSH_HOME=home
  const instances=[]
  function start(options) {
    const runtime=new Runtime(options)
    instances.push(runtime)
    return runtime
  }
  t.after(()=>{
    for(const runtime of instances) runtime.dispose()
    if(previous===undefined)delete process.env.DSH_HOME
    else process.env.DSH_HOME=previous
    rmSync(home,{recursive:true,force:true})
  })
  const app=start()
  assert.equal(app.settingsState().revision,null)
  assert.equal(existsSync(app.settingsFile),false)
  const {publicKey,privateKey}=generateKeyPairSync('ed25519')
  const settings={platformOrigin:'https://example.test/',registrationPublicKey:publicKey.export({type:'spki',format:'pem'})}
  const saved=app.saveSite({...settings,platformOrigin:'https://example.test/account-center/',revision:null})
  assert.equal(saved.platformOrigin,'https://example.test')
  assert.equal(saved.registrationPublicKey,publicKey.export({type:'spki',format:'der'}).toString('base64url'))
  const fileContents=readFileSync(app.settingsFile,'utf8')
  assert.throws(()=>app.saveSite({...settings,registrationPublicKey:privateKey.export({type:'pkcs8',format:'pem'})}),{code:'invalid-platform-key'})
  assert.throws(()=>app.saveSite({...settings,platformOrigin:'http://example.test'}),{code:'invalid-platform-origin'})
  assert.throws(()=>app.saveSite({...settings,tlsCertificate:'not a PEM certificate'}),{code:'invalid-tls-certificate'})
  assert.throws(()=>app.saveSite({...settings,revision:null}),{code:'settings-changed'})
  app.pending.add('login')
  assert.throws(()=>app.saveSite({...settings,platformOrigin:'https://other.test'}),{code:'site-in-use'})
  app.pending.clear()
  assert.equal(readFileSync(app.settingsFile,'utf8'),fileContents)
  const restarted=start({...settings,platformOrigin:'https://startup.test'})
  assert.deepEqual(restarted.settingsState(),saved)
})

test('platform signing key must be Ed25519 and public',()=>{
  const {publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'})
  assert.throws(()=>siteSettings({platformOrigin:'https://example.test',registrationPublicKey:publicKey.export({type:'spki',format:'pem'})}),{code:'invalid-platform-key'})
})

test('legacy backend stays active until a saved profile is explicitly activated', async t=>{
  const home=mkdtempSync(path.join(tmpdir(),'subaccount-profiles-'))
  const previous=process.env.DSH_HOME
  process.env.DSH_HOME=home
  const root=path.join(home,'phone-subaccount-mesh')
  mkdirSync(root)
  const settings={platformOrigin:'https://legacy.test',registrationPublicKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'pem'})}
  writeFileSync(path.join(root,'site.json'),JSON.stringify(settings))
  const app=new Runtime()
  let restarted
  t.after(()=>{
    app.dispose()
    restarted?.dispose()
    if(previous===undefined)delete process.env.DSH_HOME
    else process.env.DSH_HOME=previous
    rmSync(home,{recursive:true,force:true})
  })
  const old=app.settingsState()
  const original=app.config
  let logouts=0
  app.clients.set('sa_old',{async logout(){logouts++}})
  const backup=app.saveSite({...settings,id:null,label:'测试',platformOrigin:'http://localhost:8787',revision:old.revision})
  const id=backup.profiles.find(p=>p.id!==old.activeId).id
  assert.equal(app.config,original)
  assert.equal(logouts,0)
  assert.throws(()=>app.saveSite({action:'activate',id,revision:old.revision}),{code:'settings-changed'})
  app.pending.add('login')
  assert.throws(()=>app.saveSite({action:'activate',id}),{code:'site-in-use'})
  app.pending.clear()
  const switched=app.saveSite({action:'activate',id,revision:backup.revision})
  assert.equal(switched.platformOrigin,'http://localhost:8787')
  assert.notEqual(app.config.dataDir,original.dataDir)
  assert.equal(app.clients.size,0)
  assert.equal(logouts,1)
  await assert.rejects(app.route('POST','/api/login',null,{activeRevision:old.activeRevision}),{code:'settings-changed'})
  restarted=new Runtime()
  assert.deepEqual(restarted.settingsState(),switched)
  app.saveSite({action:'activate',id:old.activeId})
  assert.equal(app.config.dataDir,original.dataDir)
  assert.throws(()=>app.saveSite({action:'remove',id:old.activeId}),{code:'active-profile'})
  assert.equal(app.saveSite({action:'remove',id}).profiles.length,1)
})

test('address-only setup pins the discovered identity key and rejects silent replacement',async t=>{
  const home=mkdtempSync(path.join(tmpdir(),'subaccount-discovery-'))
  const before=process.env.DSH_HOME
  process.env.DSH_HOME=home
  const app=new Runtime()
  const publicKey=()=>generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url')
  let key=publicKey()
  const paths=[]
  const server=createServer((req,res)=>{
    paths.push(req.url)
    res.setHeader('Content-Type','application/json')
    res.end(JSON.stringify({registrationPublicKey:key}))
  })
  t.after(async()=>{
    app.dispose()
    await new Promise(resolve=>server.close(resolve))
    if(before===undefined)delete process.env.DSH_HOME
    else process.env.DSH_HOME=before
    rmSync(home,{recursive:true,force:true})
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const platformOrigin='http://127.0.0.1:'+server.address().port
  const settings=await app.configureSite({platformOrigin})
  assert.equal(settings.registrationPublicKey,key)
  key=publicKey()
  await assert.rejects(app.configureSite({platformOrigin}),{code:'platform-key-changed'})
  await assert.rejects(app.login({email:'example@example.test',password:'example-password'}),{code:'platform-key-changed'})
  assert.deepEqual(paths,['/.well-known/dsh-subaccount.json','/.well-known/dsh-subaccount.json','/auth/email/challenge'])
  assert.equal(app.settingsState().registrationPublicKey,settings.registrationPublicKey)
})
