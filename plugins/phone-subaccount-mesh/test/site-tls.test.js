import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import https from 'node:https'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {test} from 'node:test'
import {WebSocket, WebSocketServer} from 'ws'
import {siteDispatcher, siteWebSocketOptions} from '../src/site-tls.js'

const openssl = spawnSync('openssl', ['version']).status === 0

function makeCertificate(dir, name, ca) {
  const key = path.join(dir, name + '.key')
  const cert = path.join(dir, name + '.crt')
  const result = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-sha256',
    '-keyout', key, '-out', cert, '-subj', '/CN=127.0.0.1',
    '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost',
    '-addext', 'basicConstraints=critical,CA:' + (ca ? 'TRUE' : 'FALSE'),
    '-addext', 'keyUsage=critical,digitalSignature,keyEncipherment' + (ca ? ',keyCertSign' : ''),
    '-addext', 'extendedKeyUsage=serverAuth'], {encoding: 'utf8'})
  if (result.status !== 0) throw Error(result.stderr)
  return {key: readFileSync(key), cert: readFileSync(cert, 'utf8')}
}

test('self-signed leaf certificates are pinned, CA certificates stay trust anchors', {skip: !openssl}, async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'subaccount-site-tls-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const a = makeCertificate(dir, 'a', false)
  const b = makeCertificate(dir, 'b', false)
  const authority = makeCertificate(dir, 'authority', true)
  assert.ok(siteWebSocketOptions(a.cert).agent instanceof https.Agent)
  assert.equal(siteWebSocketOptions(a.cert).ca, undefined)
  assert.deepEqual(siteWebSocketOptions(authority.cert), {ca: authority.cert, rejectUnauthorized: true})
  const server = https.createServer({key: a.key, cert: a.cert}, (request, response) => response.end('ok'))
  const sockets = new WebSocketServer({server, path: '/mesh/v1'})
  sockets.on('connection', socket => socket.send('challenge'))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { sockets.close(); server.close() })
  const port = server.address().port
  const pinned = siteDispatcher(a.cert)
  try {
    const response = await fetch('https://127.0.0.1:' + port + '/', {dispatcher: pinned})
    assert.equal(await response.text(), 'ok')
  } finally { await pinned.close() }
  const wrong = siteDispatcher(b.cert)
  try {
    await assert.rejects(() => fetch('https://127.0.0.1:' + port + '/', {dispatcher: wrong}), error => /CERT|certificate/i.test(String(error.cause?.code ?? error.cause?.message ?? error)))
  } finally { await wrong.close() }
  const message = await new Promise((resolve, reject) => {
    const socket = new WebSocket('wss://127.0.0.1:' + port + '/mesh/v1', siteWebSocketOptions(a.cert))
    socket.once('message', data => { socket.close(); resolve(String(data)) })
    socket.once('error', reject)
  })
  assert.equal(message, 'challenge')
  await new Promise(resolve => {
    const socket = new WebSocket('wss://127.0.0.1:' + port + '/mesh/v1', siteWebSocketOptions(b.cert))
    socket.once('open', () => { socket.close(); resolve('unexpected open') })
    socket.once('error', () => resolve('rejected'))
  }).then(result => assert.equal(result, 'rejected'))
})
