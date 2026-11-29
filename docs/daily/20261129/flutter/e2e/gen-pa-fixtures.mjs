#!/usr/bin/env node
/**
 * 生成 phone-approval 手机端协议参考真值（Node/crypto，确定性）：
 * `apps/flutter/test/fixtures/pa_reference.json`
 *
 * 与 dsh 插件 `src/pairing.js` 的 canonical/签名/deviceId 规则逐字一致：
 *   deviceId = "ed25519:" + base64url(sha256(rawPub))[0:22]
 *   canonical = METHOD\npathWithQuery\nts\nnonce\nsha256Hex(body)
 *   sig = Ed25519(canonical UTF-8) → base64url
 *
 * 固定 seed 与 P0 `test/fixtures/protocol_reference.json` 相同（复用同一测试身份），
 * 便于验证「同一 P0 seed 在 PA 命名空间派生的 deviceId/签名」与 Node 实现一致。
 *
 * 用法：node docs/daily/20261129/flutter/e2e/gen-pa-fixtures.mjs
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const HERE = import.meta.dirname
const ROOT = path.resolve(HERE, '../../../../..') // night-cruising-apps
const OUT = path.join(ROOT, 'apps/flutter/test/fixtures/pa_reference.json')

const seed = Buffer.from(
  '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f',
  'hex',
)
const privateKey = crypto.createPrivateKey({
  key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]),
  format: 'der',
  type: 'pkcs8',
})
const publicKey = crypto.createPublicKey(privateKey)
const spki = publicKey.export({ type: 'spki', format: 'der' })
const rawPub = spki.subarray(spki.length - 32)

const b64u = buffer => buffer.toString('base64url')
const sha256Hex = text => crypto.createHash('sha256').update(text).digest('hex')
const sha256Bytes = buffer => crypto.createHash('sha256').update(buffer).digest()

const deviceId = `ed25519:${b64u(sha256Bytes(rawPub)).slice(0, 22)}`
const pubKey = b64u(rawPub)

const b64uOfHex = text => b64u(Buffer.from(text, 'hex'))
const publicKeyPem =
  `-----BEGIN PUBLIC KEY-----\n${spki.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END PUBLIC KEY-----\n`

function signCanonical(canonical) {
  return b64u(crypto.sign(null, Buffer.from(canonical, 'utf8'), privateKey))
}

function vector(method, pathWithQuery, body, ts, nonce) {
  const canonical = `${method.toUpperCase()}\n${pathWithQuery}\n${ts}\n${nonce}\n${sha256Hex(body)}`
  return {
    method: method.toUpperCase(),
    pathWithQuery,
    body,
    ts,
    nonce,
    bodySha256Hex: sha256Hex(body),
    canonical,
    signature: signCanonical(canonical),
  }
}

const fixture = {
  note:
    'phone-approval 手机端协议参考真值；node:crypto 确定性生成（gen-pa-fixtures.mjs）。' +
    '与 dsh plugins/phone-approval/src/pairing.js 的 deviceId/canonical/签名规则一致。',
  protocol: 1,
  seedHex: seed.toString('hex'),
  publicKeySpkiPem: publicKeyPem,
  rawPublicKeyB64u: pubKey,
  deviceId,
  requests: {
    state: vector('GET', '/pa/v1/state?after=3', '', '1795898000000', 'AAECAwQFBgcICQoLDA0ODw'),
    ping: vector('GET', '/pa/v1/ping', '', '1795898000500', 'AAECAwQFBgcICQoLDA0OEQ'),
    decision: vector(
      'POST',
      '/pa/v1/decision',
      '{"relayId":"ra_test-0001","decision":"allowed-once"}',
      '1795898001000',
      'AAECAwQFBgcICQoLDA0OEg',
    ),
    decisionReject: vector(
      'POST',
      '/pa/v1/decision',
      '{"relayId":"ra_test-0001","decision":"rejected"}',
      '1795898002000',
      'AAECAwQFBgcICQoLDA0OEw',
    ),
  },
  headersExample: {
    'x-pa-device': deviceId,
    'x-pa-ts': '1795898000000',
    'x-pa-nonce': 'AAECAwQFBgcICQoLDA0ODw',
    'x-pa-sig': signCanonical(
      `GET\n/pa/v1/state?after=3\n1795898000000\nAAECAwQFBgcICQoLDA0ODw\n${sha256Hex('')}`,
    ),
  },
  rawPublicKeyHex: rawPub.toString('hex'),
  b64uOfHexExample: b64uOfHex('00010203'),
}

fs.mkdirSync(path.dirname(OUT), { recursive: true })
fs.writeFileSync(OUT, `${JSON.stringify(fixture, null, 2)}\n`)
console.log(`wrote ${OUT}`)
console.log(`deviceId=${deviceId}`)
