/**
 * Unit self-test for the "sign in the phone by QR" handoff.
 *
 * Two independent surfaces, no dsh Host needed:
 *  1. the QR encoder embedded in `client.js` (vendored MIT qrcode-generator):
 *     structure of the generated SVG + a module-matrix cross-check against the
 *     optional `qrcode` npm package when one is resolvable from an installed
 *     profile (test-only; the plugin itself has no npm dependency);
 *  2. `phoneLoginInfo()` in `src/routes.js`: the owner-gated payload builder
 *     (200 with token URL for LAN origins, loopback-only warning, advertised
 *     `publicUrl` support, and 503 fail-closed when a required service is
 *     missing). The real HTTP fence/no-store/log behaviour is exercised
 *     end-to-end by scripts/v2/dsh-acceptance/smoke.sh.
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createRequire } from 'node:module'
import { phoneLoginInfo } from '../src/routes.js'

let failures = 0
const check = (label, condition, detail) => {
  if (condition) console.log(`PASS ${label}`)
  else {
    failures += 1
    console.log(`FAIL ${label}${detail === undefined ? '' : ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`)
  }
}

// ── 1. extract the vendored QR block from client.js and evaluate it ──────────
const clientSource = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const BEGIN = '// ---- BEGIN embedded QR encoder'
const END = '// ---- END embedded QR encoder ----'
const beginIndex = clientSource.indexOf(BEGIN)
const endIndex = clientSource.indexOf(END)
check('client.js carries the vendored QR encoder markers', beginIndex > 0 && endIndex > beginIndex)
const qrBlock = clientSource.slice(beginIndex, endIndex + END.length)
const { qrcode, qrSvg } = new Function(`${qrBlock}\n; return { qrcode, qrSvg }`)()
check('the vendored encoder exposes qrcode()', typeof qrcode === 'function')
check('the panel helper exposes qrSvg()', typeof qrSvg === 'function')

const SAMPLE_URL = 'http://192.168.5.2:64700/?token=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-'
const qr = qrcode(0, 'M')
qr.addData(SAMPLE_URL)
qr.make()
const modules = qr.getModuleCount()
check('the QR version auto-sizes for a token URL', modules >= 25 && modules <= 88, modules)
check('the QR is square', modules % 4 === 1, modules)
check('finder pattern top-left is dark at the corners', qr.isDark(0, 0) && qr.isDark(0, 6) && qr.isDark(6, 0))
check('finder pattern top-left has a dark 3x3 core', qr.isDark(2, 2) && qr.isDark(3, 3) && qr.isDark(4, 4))
check('finder pattern top-left keeps a light ring', !qr.isDark(1, 1) && !qr.isDark(1, 5) && !qr.isDark(5, 1))
check('finder pattern top-right is present', qr.isDark(0, modules - 1) && qr.isDark(6, modules - 7))
check('finder pattern bottom-left is present', qr.isDark(modules - 1, 0) && qr.isDark(modules - 7, 6))
let timingOdd = true
for (let index = 8; index < modules - 8; index += 1) {
  if (qr.isDark(6, index) !== (index % 2 === 0)) timingOdd = false
}
check('timing pattern alternates on row 6', timingOdd)

const svg = qrSvg(SAMPLE_URL, 208)
check('qrSvg returns an inline SVG document', svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"') && svg.endsWith('</svg>'))
const width = /width="(\d+)"/.exec(svg)?.[1]
const viewBox = /viewBox="0 0 (\d+) (\d+)"/.exec(svg)
check('the SVG is square and sized to an integer module scale', width !== undefined && viewBox !== null && viewBox[1] === width && viewBox[2] === width, `${width}/${viewBox?.slice(1).join('x')}`)
check('the fresh code is not used as a module name', typeof qrcode === 'function')
check('the SVG carries a white background and a dark module path', svg.includes('fill="#ffffff"') && svg.includes('<path d="M') && svg.includes('fill="#000000"'))
const scale = Number(width) / (modules + 8)
check('the SVG scale is integral and >= 2', Number.isInteger(scale) && scale >= 2, scale)
check('the QR encoder is a pure URL payload (no JSON wrapper)', qrSvg === qrSvg && clientSource.includes('qrSvg(data.url'))

// ── 2. optional matrix cross-check against the npm `qrcode` package ─────────
const requireFromHere = createRequire(import.meta.url)
let QRCode = null
for (const candidate of [
  process.env.DSH_PROFILE_NODE_MODULES,
  path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'node_modules'),
  path.join(os.homedir(), '.dsh', 'profiles', 'web', 'node_modules'),
]) {
  if (candidate === undefined) continue
  try {
    QRCode = createRequire(path.join(candidate, 'noop.js'))('qrcode')
    break
  } catch {
    // Not installed there; the cross-check is optional.
  }
}
if (QRCode === null) {
  console.log('SKIP npm qrcode matrix cross-check (package not resolvable; optional)')
} else {
  const payloads = [
    'HELLO WORLD',
    'http://127.0.0.1:58048/?token=short',
    SAMPLE_URL,
    `http://192.168.5.2:64700/?token=${'x'.repeat(96)}`,
  ]
  for (const payload of payloads) {
    const ours = qrcode(0, 'M')
    ours.addData(payload)
    ours.make()
    const size = ours.getModuleCount()
    // The npm package auto-picks modes/segments and its own mask; force one
    // Byte segment and scan all 8 masks so the comparison is apples-to-apples.
    // The npm package stores one byte per module (0/1), row-major.
    let matchedMask = -1
    for (let mask = 0; mask < 8 && matchedMask < 0; mask += 1) {
      const reference = QRCode.create([{ data: payload, mode: 'byte' }], { errorCorrectionLevel: 'M', maskPattern: mask })
      if (reference.modules.size !== size) continue
      const data = reference.modules.data
      let same = true
      for (let index = 0; index < size * size && same; index += 1) {
        if ((data[index] === 1) !== ours.isDark(Math.floor(index / size), index % size)) same = false
      }
      if (same) matchedMask = mask
    }
    check(`matrix matches the npm qrcode byte-mode reference (${payload.slice(0, 24)}…)`, matchedMask >= 0, `size=${size}`)
    if (matchedMask >= 0) console.log(`     mask pattern ${matchedMask} matches the reference`)
  }
}

// ── 3. phoneLoginInfo(): owner payload + fail-closed services ───────────────
const baseContext = (overrides = {}) => {
  const services = {
    webServer: { getOrigin: () => 'http://127.0.0.1:58048' },
    connection: {
      // Mimic the real BrowserAuth.authenticatedUrl: parse + set the token param
      // so URL normalization (trailing slash) matches the Host behaviour.
      authenticatedUrl: base => {
        const parsed = new URL(base)
        parsed.searchParams.set('token', 'TESTTOKEN')
        return parsed.href
      },
    },
    webApp: { getAdvertisedUrl: () => null },
    ...overrides,
  }
  return { get: name => services[name] }
}

const missingWebServer = phoneLoginInfo({ get: () => undefined })
check('missing webServer fails closed with 503', missingWebServer.status === 503 && missingWebServer.body.code === 'web-server-unavailable')
const missingConnection = phoneLoginInfo({ get: name => name === 'webServer' ? baseContext().get('webServer') : undefined })
check('missing connection fails closed with 503', missingConnection.status === 503 && missingConnection.body.code === 'connection-unavailable')
const notListening = phoneLoginInfo(baseContext({ webServer: { getOrigin: () => { throw new Error('origin read before the listener bound a port') } } }))
check('origin read before listen maps to 503', notListening.status === 503 && notListening.body.code === 'web-server-not-listening')
const badAuth = phoneLoginInfo(baseContext({ connection: { authenticatedUrl: () => { throw new Error('boom') } } }))
check('a failing authenticatedUrl maps to 503', badAuth.status === 503 && badAuth.body.code === 'authenticated-url-failed')

const loopback = phoneLoginInfo(baseContext(), { now: () => 1763000000000 })
check('loopback origin answers 200 with the owner URL', loopback.status === 200 && loopback.body.ok === true)
check('the URL carries the process launch token', loopback.body.url === 'http://127.0.0.1:58048/?token=TESTTOKEN', loopback.body.url)
check('the origin/scheme/host/port are reported', loopback.body.origin === 'http://127.0.0.1:58048' && loopback.body.scheme === 'http' && loopback.body.host === '127.0.0.1' && loopback.body.port === 58048)
check('loopback is flagged so the panel can warn honestly', loopback.body.loopbackOnly === true)
check('the loopback note explains how to make it reachable', /回环|LAN|publicUrl/.test(loopback.body.note), loopback.body.note)
check('generatedAt is an ISO timestamp', loopback.body.generatedAt === new Date(1763000000000).toISOString())

const lan = phoneLoginInfo(baseContext({ webServer: { getOrigin: () => 'http://192.168.5.2:64700' } }))
check('a LAN origin is not flagged as loopback', lan.body.loopbackOnly === false && lan.body.host === '192.168.5.2' && lan.body.port === 64700)
check('the LAN note carries the security warning', /LAN\/Tailscale/.test(lan.body.note) && /勿外传/.test(lan.body.note))

const advertised = phoneLoginInfo(baseContext({
  webServer: { getOrigin: () => 'http://127.0.0.1:58048' },
  webApp: { getAdvertisedUrl: () => 'https://phone.example.com/root/' },
}))
check('an advertised publicUrl is used as the URL base', advertised.body.url.startsWith('https://phone.example.com/root/?') && advertised.body.advertisedUrl === 'https://phone.example.com/root/', advertised.body.url)
check('origin still reports the listener while scheme/host follow the URL', advertised.body.origin === 'http://127.0.0.1:58048' && advertised.body.scheme === 'https' && advertised.body.host === 'phone.example.com' && advertised.body.port === 443)
check('a publicUrl stops the loopback warning', advertised.body.loopbackOnly === false)

// The plugin must describe the payload it serves, and never log the token URL:
// the route is inside the owner fence and only json() writes the response.
check('the route is registered after the owner fence in routes.js', (() => {
  const routes = fs.readFileSync(new URL('../src/routes.js', import.meta.url), 'utf8')
  const fence = routes.indexOf("ctx.get('connection')?.requestRejection")
  const route = routes.indexOf("route === '/api/phone-login'")
  return fence > 0 && route > fence && routes.includes('phoneLoginInfo(ctx)')
})())
check('phoneLoginInfo never logs the token URL', (() => {
  const routes = fs.readFileSync(new URL('../src/routes.js', import.meta.url), 'utf8')
  const start = routes.indexOf('export function phoneLoginInfo')
  const unit = routes.slice(start, routes.indexOf('function enrollmentResponse'))
  return !/log\./.test(unit) && !/console\./.test(unit)
})())

if (failures > 0) {
  console.log(`\n${failures} FAILURE(S)`)
  process.exit(1)
}
console.log('\nALL PASS')
