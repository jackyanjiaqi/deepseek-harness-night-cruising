import { createPublicKey, diffieHellman, hkdfSync, createCipheriv, createDecipheriv, verify } from 'node:crypto'
import { canonical, subDomainIdOf, verifyPlatformRecord } from './domain.js'
import { digest } from './identity.js'

export const hello = ({peerId,challenge,xpk}) => canonical({purpose:'dsh-subaccount-mesh/v1',peerId,challenge,xpk})

function parseKey(encoded, algorithm) {
  const key = createPublicKey({key:Buffer.from(encoded,'base64url'),format:'der',type:'spki'})
  if (key.asymmetricKeyType !== algorithm || key.export({format:'der',type:'spki'}).toString('base64url') !== encoded) throw Error('invalid-link-key')
  return key
}

export function checkPresence(record,pin) {
  const p = verifyPlatformRecord(record,pin,'dsh-subaccount-presence','mesh/connect')
  if (p.domainId !== subDomainIdOf(null,p.subId) || p.peerId !== p.subId+'/'+p.devicePub ||
      digest(Buffer.from(p.devicePubSpki,'base64url')).slice(0,22) !== p.devicePub ||
      !Number.isSafeInteger(p.exp) || p.exp <= Date.now()/1000 || !/^[\w-]{43}$/.test(p.challenge) ||
      !verify(null,Buffer.from(hello(p)),parseKey(p.devicePubSpki,'ed25519'),Buffer.from(p.deviceSig,'base64url'))) throw Error('invalid-presence')
  parseKey(p.xpk,'x25519')
  return p
}

export function frameCrypto(privateKey,remote,sender,recipient,seq,carrier) {
  if (!Number.isSafeInteger(seq) || seq < 1) throw Error('invalid-sequence')
  const context = Buffer.from(canonical(['dsh-subaccount-frame/v1',carrier,sender.peerId,sender.challenge,recipient.peerId,recipient.challenge]))
  const secret = diffieHellman({privateKey,publicKey:parseKey(remote.xpk,'x25519')})
  const key = Buffer.from(hkdfSync('sha256',secret,Buffer.alloc(0),context,32))
  secret.fill(0)
  const iv = Buffer.alloc(12)
  iv.writeBigUInt64BE(BigInt(seq),4)
  const aad = Buffer.concat([context,iv])
  return {
    encrypt(value) {
      const cipher = createCipheriv('aes-256-gcm',key,iv)
      key.fill(0)
      cipher.setAAD(aad)
      return Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64url')
    },
    decrypt(encoded) {
      const bytes = Buffer.from(encoded,'base64url')
      const cipher = createDecipheriv('aes-256-gcm',key,iv)
      key.fill(0)
      cipher.setAAD(aad)
      cipher.setAuthTag(bytes.subarray(-16))
      return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(0,-16)),cipher.final()]).toString('utf8'))
    }
  }
}
