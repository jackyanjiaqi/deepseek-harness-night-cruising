import { createHash, createCipheriv, createDecipheriv, createPrivateKey, createPublicKey,
  generateKeyPairSync, randomBytes, scrypt, sign } from 'node:crypto'
import {fetch} from 'undici'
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
  const sitePath = ['/', '/account-center', '/account-center/'].includes(url.pathname)
  if (url.username || url.password || !sitePath || url.search || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))) {
    throw Error('invalid-platform-origin')
  }
  return url.origin
}

const spkiEd25519Prefix = Buffer.from('302a300506032b6570032100', 'hex')

/** Accept an Ed25519 SPKI DER public key in base64url (padding tolerated) and return its canonical unpadded form. */
export function registrationKey(value) {
  const der = Buffer.from(String(value).trim().replace(/-/g,'+').replace(/_/g,'/'), 'base64')
  if (der.length !== 44 || !der.subarray(0,12).equals(spkiEd25519Prefix)) throw Error('invalid-registration-key')
  const key = createPublicKey({key:der,format:'der',type:'spki'})
  if (key.asymmetricKeyType !== 'ed25519') throw Error('invalid-registration-key')
  return der.toString('base64url')
}

export async function request(site, route, body, token) {
  const {origin,dispatcher} = typeof site === 'string' ? {origin:site} : site
  const res = await fetch(origin + route, {
    dispatcher,
    method: body === undefined ? 'GET' : 'POST', redirect:'error',
    headers: { ...(token ? { authorization: 'Bearer '+token } : {}), ...(body === undefined ? {} : {'content-type':'application/json'}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  }).catch(err=>{
    if (/CERT|ISSUER|UNABLE_TO_VERIFY_LEAF/.test(err.cause?.code || '')) throw problem(502,'platform-tls-failed')
    throw problem(502,'platform-unreachable')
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

export function checkAccessToken(token,expiresAt) {
  if(!Number.isSafeInteger(expiresAt) || expiresAt<=0)throw problem(502,'server-expiry-required')
  if(expiresAt<=Date.now())throw problem(401,'remembered-session-expired')
  const match=typeof token==='string' && /^v1\.(\d{1,15})\.[\w-]{43}$/.exec(token)
  if(!match || match[1]!==String(expiresAt))throw problem(502,'invalid-session-response')
}

export async function signIn(config, credentials) {
  const {origin, pin, domains, subjects, dataDir} = config
  const {email,password,deviceName} = credentials
  if (typeof email !== 'string' || typeof password !== 'string') throw problem(400,'credentials-required')
  const accountKey = digest([origin,pin,email.trim().toLowerCase()].join('\n'))
  const device = await deviceIdentity(path.join(dataDir,'keys'),accountKey,password)
  const devicePubSpki = encodedKey(createPublicKey(device.privateKey))
  const devicePub = digest(Buffer.from(devicePubSpki,'base64url')).slice(0,22)
  const {challenge,registrationPublicKey} = await request(config,'/auth/email/challenge',{email,devicePub,devicePubSpki})
  if (registrationPublicKey!==undefined && registrationPublicKey!==pin) throw problem(409,'platform-key-changed')
  const {token,deviceCert,subId,domainId,sessionExpiresAt,refreshToken,refreshExpiresAt} = await request(config,'/auth/email/login',{
    email,password,rememberDevice:true,deviceType:'desktop',deviceName:deviceName || 'DSH',devicePub,challenge,deviceSig:proof(device.privateKey,'dsh-email-login/v1|'+challenge)
  })
  try {
    checkAccessToken(token,sessionExpiresAt)
    if(typeof refreshToken!=='string' || !Number.isSafeInteger(refreshExpiresAt) ||
        !/^r1\.\d{1,15}\.[\w-]{43}$/.test(refreshToken) || refreshToken.split('.')[1]!==String(refreshExpiresAt))
      throw problem(502,'server-refresh-required')
    let cert
    try { cert = verifyPlatformRecord(deviceCert,pin,'dsh-devcert','device/identity') }
    catch { throw problem(502,'platform-signature-invalid') }
    if (cert.subId !== subId || cert.domainId !== domainId || cert.sub !== devicePub || cert.devicePubSpki !== devicePubSpki ||
        cert.exp <= Date.now()/1000) throw Error('invalid-device-certificate')
    await device.save()
    const bundle = await request(config,'/account/mesh-registration',undefined,token)
    const registration = verifyPlatformRecord(bundle.registration,pin,'dsh-domain-registration','domain/register')
    const roster = verifyPlatformRecord(bundle.roster,pin,'dsh-subject-snapshot','devices/snapshot')
    if (registration.subId !== subId || registration.scheme !== 'standalone' || registration.domainId !== domainId ||
        roster.subId !== subId || roster.domainId !== domainId || roster.domainRevEpoch !== registration.domainRevEpoch) throw Error('unverified-registration')
    domains.saveRegistration(registration)
    if (subjects.applyVerifiedSnapshot(roster) === 'stale' || !subjects.getActiveBinding({...cert,devicePub})) throw Error('unverified-device')
    const profile = await request(config,'/account/me',undefined,token)
    const displayName = profile?.subId === subId && typeof profile.displayName === 'string' ? profile.displayName.trim() : ''
    const identity={privateKey:device.privateKey,token,subId,displayName,domainId,devicePub,peerId:subId+'/'+devicePub,expiresAt:sessionExpiresAt,refreshToken,refreshExpiresAt}
    if(profile?.subId!==subId || profile.devicePub!==devicePub || !profile.csrfToken)throw problem(502,'invalid-session-response')
    identity.rememberSecret=profile.csrfToken
    return identity
  } catch (e) { await request(config,'/auth/logout',{},token).catch(()=>{}); throw e }
}
