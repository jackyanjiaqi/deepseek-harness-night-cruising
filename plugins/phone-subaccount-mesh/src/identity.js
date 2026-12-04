import { createHash, createCipheriv, createDecipheriv, createPrivateKey, createPublicKey,
  generateKeyPairSync, randomBytes, scrypt, sign } from 'node:crypto'
import { promisify } from 'node:util'
import { readFile, writeFile, link, unlink, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { verifyPlatformRecord } from './domain.js'

export const digest = bytes => createHash('sha256').update(bytes).digest('base64url')
export const encodedKey = key => key.export({ format: 'der', type: 'spki' }).toString('base64url')
export const problem = (status, code) => Object.assign(new Error(code), { status, code })
export const proof = (key, text) => sign(null, Buffer.from(text), key).toString('base64url')

export function platformOrigin(value) {
  const url = new URL(value)
  if (url.username || url.password || url.origin !== url.href.replace(/\/$/, '') ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))) {
    throw Error('invalid-platform-origin')
  }
  return url.origin
}

export async function request(origin, route, body, token) {
  const res = await fetch(origin + route, {
    method: body === undefined ? 'GET' : 'POST', redirect:'error',
    headers: { ...(token ? { authorization: 'Bearer '+token } : {}), ...(body === undefined ? {} : {'content-type':'application/json'}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const data = await res.json()
  if (!res.ok) throw problem(res.status, data.code || 'platform-error')
  return data
}

async function deviceIdentity(dir, accountKey, password) {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const file = path.join(dir, accountKey+'.json')
  let existing
  try { existing = JSON.parse(await readFile(file,'utf8')) } catch (e) { if (e.code !== 'ENOENT') throw e }
  const salt = existing ? Buffer.from(existing.salt,'base64url') : randomBytes(16)
  const key = await promisify(scrypt)(password, salt, 32, {N:32768,r:8,p:1,maxmem:67108864})
  try {
    if (existing) {
      const cipher = createDecipheriv('aes-256-gcm',key,Buffer.from(existing.iv,'base64url'))
      cipher.setAAD(Buffer.from(accountKey))
      cipher.setAuthTag(Buffer.from(existing.tag,'base64url'))
      let der
      try {
        der = Buffer.concat([cipher.update(Buffer.from(existing.sealed,'base64url')),cipher.final()])
        return {privateKey:createPrivateKey({key:der,format:'der',type:'pkcs8'}),save:async()=>{}}
      } catch { throw problem(401,'invalid-login') } finally { der?.fill(0) }
    }
    const {privateKey} = generateKeyPairSync('ed25519')
    const der = privateKey.export({format:'der',type:'pkcs8'})
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm',key,iv)
    cipher.setAAD(Buffer.from(accountKey))
    let sealed
    try { sealed = Buffer.concat([cipher.update(der),cipher.final()]) } finally { der.fill(0) }
    const encoded = JSON.stringify({v:1,salt:salt.toString('base64url'),iv:iv.toString('base64url'),
      sealed:sealed.toString('base64url'),tag:cipher.getAuthTag().toString('base64url')})
    return {privateKey, save:async()=>{
      const tmp = file+'.'+randomBytes(12).toString('hex')
      await writeFile(tmp,encoded,{flag:'wx',mode:0o600,flush:true})
      try { await link(tmp,file) } finally { await unlink(tmp) }
    }}
  } finally { key.fill(0) }
}

export async function signIn(config, credentials) {
  const {origin, pin, domains, subjects, dataDir} = config
  const {email,password,deviceName} = credentials
  if (typeof email !== 'string' || typeof password !== 'string') throw problem(400,'credentials-required')
  const accountKey = digest([origin,pin,email.trim().toLowerCase()].join('\n'))
  const device = await deviceIdentity(path.join(dataDir,'keys'),accountKey,password)
  const devicePubSpki = encodedKey(createPublicKey(device.privateKey))
  const devicePub = digest(Buffer.from(devicePubSpki,'base64url')).slice(0,22)
  const {challenge} = await request(origin,'/auth/email/challenge',{email,devicePub,devicePubSpki})
  const {token,deviceCert,subId,domainId} = await request(origin,'/auth/email/login',{
    email,password,deviceName:deviceName || 'DSH',devicePub,challenge,deviceSig:proof(device.privateKey,'dsh-email-login/v1|'+challenge)
  })
  try {
    const cert = verifyPlatformRecord(deviceCert,pin,'dsh-devcert','device/identity')
    if (cert.subId !== subId || cert.domainId !== domainId || cert.sub !== devicePub || cert.devicePubSpki !== devicePubSpki ||
        cert.exp <= Date.now()/1000) throw Error('invalid-device-certificate')
    await device.save()
    const bundle = await request(origin,'/account/mesh-registration',undefined,token)
    const registration = verifyPlatformRecord(bundle.registration,pin,'dsh-domain-registration','domain/register')
    const roster = verifyPlatformRecord(bundle.roster,pin,'dsh-subject-snapshot','devices/snapshot')
    if (registration.subId !== subId || registration.scheme !== 'standalone' || registration.domainId !== domainId ||
        roster.subId !== subId || roster.domainId !== domainId || roster.domainRevEpoch !== registration.domainRevEpoch) throw Error('unverified-registration')
    domains.saveRegistration(registration)
    if (subjects.applyVerifiedSnapshot(roster) === 'stale' || !subjects.getActiveBinding({...cert,devicePub})) throw Error('unverified-device')
    return {privateKey:device.privateKey,token,subId,domainId,devicePub,peerId:subId+'/'+devicePub}
  } catch (e) { await request(origin,'/auth/logout',{},token).catch(()=>{}); throw e }
}
