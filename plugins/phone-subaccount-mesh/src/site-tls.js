import {X509Certificate} from 'node:crypto'
import https from 'node:https'
import tls from 'node:tls'
import {Agent, buildConnector} from 'undici'

// Electron ships BoringSSL, which refuses a self-signed leaf certificate as a
// trust anchor even when passed as `ca`. A CA:FALSE certificate is therefore
// pinned by fingerprint: the connection skips chain validation and accepts only
// the exact imported certificate, with its validity and host identity checked.
function mismatch() {
  return Object.assign(new Error('platform certificate mismatch'), {code:'ERR_TLS_CERT_PIN_MISMATCH'})
}

function verifyPinned(certificate, peer, hostname) {
  if (!peer || typeof peer !== 'object') return mismatch()
  const same = certificate.raw && peer.raw
    ? certificate.raw.equals(peer.raw)
    : certificate.fingerprint256 === peer.fingerprint256
  if (!same) return mismatch()
  const now = Date.now()
  if (!(now >= Date.parse(certificate.validFrom) && now <= Date.parse(certificate.validTo))) return mismatch()
  return tls.checkServerIdentity(hostname, peer)
}

function pinnedConnector(certificate) {
  const connect = buildConnector({rejectUnauthorized:false})
  return (options, callback) => connect(options, (error, socket) => {
    if (error) return callback(error)
    const problem = verifyPinned(certificate, socket.getPeerCertificate(), options.servername || options.hostname)
    if (problem) { socket.destroy(); return callback(problem) }
    callback(null, socket)
  })
}

class PinnedHttpsAgent extends https.Agent {
  constructor(certificate) {
    super({keepAlive:false})
    this.certificate = certificate
  }
  createConnection(options, callback) {
    const socket = tls.connect({...options, rejectUnauthorized:false})
    let settled = false
    const finish = error => {
      if (settled) return
      settled = true
      if (error) socket.destroy()
      callback(error ?? null, socket)
    }
    socket.once('secureConnect', () => {
      const problem = verifyPinned(this.certificate, socket.getPeerCertificate(), options.servername || options.host)
      finish(problem ?? null)
    })
    socket.once('error', finish)
    return undefined
  }
}

export function siteDispatcher(tlsCertificate) {
  if (!tlsCertificate) return undefined
  const certificate = new X509Certificate(tlsCertificate)
  if (certificate.ca) return new Agent({connect:{ca:tlsCertificate,rejectUnauthorized:true}})
  return new Agent({connect:pinnedConnector(certificate)})
}

export function siteWebSocketOptions(tlsCertificate) {
  if (!tlsCertificate) return {}
  const certificate = new X509Certificate(tlsCertificate)
  if (certificate.ca) return {ca:tlsCertificate,rejectUnauthorized:true}
  return {agent:new PinnedHttpsAgent(certificate)}
}
