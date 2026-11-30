// 截图线上首页与下载页，用于发布后目检（2026-12-01 部署核查）。
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const base = 'https://deepseek-harness.partyplay.top'
const pages = [
  ['index', '/'],
  ['downloads', '/downloads.html'],
]

const profile = await fs.mkdtemp('/tmp/nc-shot-')
const child = spawn(
  chrome,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--hide-scrollbars',
    '--remote-debugging-port=0',
    '--remote-allow-origins=*',
    `--user-data-dir=${profile}`,
    '--window-size=1440,1000',
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'pipe'] },
)
let log = ''
child.stderr.on('data', (d) => (log += d))
let endpoint
for (let i = 0; i < 100; i += 1) {
  const m = log.match(/DevTools listening on (ws:\/\/\S+)/)
  if (m) {
    endpoint = m[1]
    break
  }
  await new Promise((r) => setTimeout(r, 100))
}
const port = new URL(endpoint).port
const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
const socket = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl)
await new Promise((res, rej) => {
  socket.onopen = res
  socket.onerror = rej
})
let id = 0
const pending = new Map()
socket.onmessage = (e) => {
  const msg = JSON.parse(e.data)
  if (msg.id && pending.has(msg.id)) {
    const p = pending.get(msg.id)
    pending.delete(msg.id)
    msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result)
  }
}
const cdp = (method, params = {}) =>
  new Promise((res, rej) => {
    const rid = ++id
    pending.set(rid, { resolve: res, reject: rej })
    socket.send(JSON.stringify({ id: rid, method, params }))
  })
const evaluate = async (expression) => {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text)
  return r.result.value
}

await cdp('Runtime.enable')
await cdp('Page.enable')
await cdp('Emulation.setDeviceMetricsOverride', { width: Number(process.env.W||1440), height: 1000, deviceScaleFactor: 1, mobile: false })

for (const [name, path] of pages) {
  await cdp('Page.navigate', { url: base + path })
  await new Promise((r) => setTimeout(r, 4500))
  const info = await evaluate(`(() => ({
    title: document.title,
    height: Math.max(document.body.scrollHeight, document.documentElement.scrollHeight),
    badges: [...document.querySelectorAll('.desk-badge')].map(b => b.textContent + ':' + b.className).join(' | '),
    releaseVersion: document.querySelector('.release-version')?.textContent ?? null,
    footer: document.querySelector('#footer-info')?.textContent ?? null,
    firstFile: document.querySelector('.desk-state')?.textContent ?? null,
    links: [...document.querySelectorAll('a.button')].slice(0, 6).map(a => a.getAttribute('href')),
  }))()`)
  const shot = await cdp('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: Number(process.env.W||1440), height: Math.min(info.height, 5200), scale: 1 },
  })
  const suffix = process.env.W ? '-' + process.env.W : ''
  await fs.writeFile(join(here, name + suffix + '.png'), Buffer.from(shot.data, 'base64'))
  console.log(name, JSON.stringify(info, null, 2))
}

socket.close()
child.kill()
