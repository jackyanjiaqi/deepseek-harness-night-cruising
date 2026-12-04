import {createPublicKey, randomUUID, X509Certificate} from 'node:crypto'
import {mkdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import path from 'node:path'
import {Agent} from 'undici'
import {encodedKey, platformOrigin, problem, request} from './identity.js'

function certificate(input) {
  if (!/^-----BEGIN CERTIFICATE-----\s+[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----$/.test(input)) throw Error('invalid-certificate')
  return new X509Certificate(input)
}

function signingKey(input) {
  try {
    const text = input.trim()
    let key
    if (text.startsWith('-----BEGIN CERTIFICATE-----')) {
      key = certificate(text).publicKey
    } else if (/^-----BEGIN PUBLIC KEY-----\s+[A-Za-z0-9+/=\s]+-----END PUBLIC KEY-----$/.test(text)) {
      key = createPublicKey(text)
    } else {
      key = createPublicKey({key:Buffer.from(text,'base64url'), format:'der', type:'spki'})
      if (encodedKey(key) !== text) throw Error('invalid-encoding')
    }
    if (key.asymmetricKeyType !== 'ed25519') throw Error('invalid-algorithm')
    return encodedKey(key)
  } catch { throw problem(400,'invalid-platform-key') }
}

function endpointSettings(input) {
  let origin
  try { origin = platformOrigin(input.platformOrigin.trim()) }
  catch { throw problem(400,'invalid-platform-origin') }
  let tlsCertificate = ''
  if (input.tlsCertificate) {
    try { tlsCertificate = certificate(input.tlsCertificate.trim()).toString().trim() }
    catch { throw problem(400,'invalid-tls-certificate') }
    if (!origin.startsWith('https://')) throw problem(400,'tls-requires-https')
  }
  return {platformOrigin:origin,tlsCertificate}
}

export function siteSettings(input) {
  const {platformOrigin,tlsCertificate}=endpointSettings(input)
  return {platformOrigin,registrationPublicKey:signingKey(input.registrationPublicKey),tlsCertificate}
}

export function siteDispatcher(tlsCertificate) {
  return tlsCertificate ? new Agent({connect:{ca:tlsCertificate,rejectUnauthorized:true}}) : undefined
}

export async function discoverSite(input) {
  const {platformOrigin:origin,tlsCertificate}=endpointSettings(input)
  const dispatcher=siteDispatcher(tlsCertificate)
  try {
    const metadata=await request({origin,dispatcher},'/.well-known/dsh-subaccount.json')
    if (!metadata?.registrationPublicKey) throw problem(502,'platform-key-unavailable')
    return {platformOrigin:origin,tlsCertificate,registrationPublicKey:signingKey(metadata.registrationPublicKey)}
  } catch(err) {
    if (err.status===404 || err instanceof SyntaxError) throw problem(502,'platform-key-unavailable')
    throw err
  } finally { await dispatcher?.close() }
}

export function siteProfile(id,input) {
  if (typeof id !== 'string' || !id || (input.label != null && typeof input.label !== 'string')) throw problem(400,'invalid-profile')
  return {id,label:(input.label ?? '').trim(),...siteSettings(input)}
}

export function readSettings(file, defaults) {
  let saved
  try { saved = JSON.parse(readFileSync(file,'utf8')) }
  catch (err) {
    if (err.code !== 'ENOENT') throw err
    if (!defaults.platformOrigin && !defaults.registrationPublicKey) return {profiles:[],activeId:null}
    saved = defaults
  }
  if (!saved || typeof saved !== 'object') throw problem(400,'invalid-profile')
  if (!Object.hasOwn(saved,'profiles')) {
    return {profiles:[siteProfile('default',saved)],activeId:'default'}
  }
  if (!Array.isArray(saved.profiles)) throw problem(400,'invalid-profile')
  const profiles = saved.profiles.map(p=>siteProfile(p?.id,p))
  if (new Set(profiles.map(p=>p.id)).size !== profiles.length ||
      (profiles.length ? !profiles.some(p=>p.id===saved.activeId) : saved.activeId!==null)) throw problem(400,'invalid-profile')
  return {profiles,activeId:saved.activeId}
}

export function writeSettings(file, settings) {
  mkdirSync(path.dirname(file),{recursive:true,mode:0o700})
  const temp = file+'.'+randomUUID()
  try {
    writeFileSync(temp,JSON.stringify(settings,null,2)+'\n',{mode:0o600,flag:'wx',flush:true})
    renameSync(temp,file)
  } finally { rmSync(temp,{force:true}) }
}
