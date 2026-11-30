// Live homepage check: footer ICP link, horizontal carousel geometry, autoplay advance.
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const profile = await fs.mkdtemp('/tmp/nc-live-')
const child = spawn(chrome, ['--headless=new','--no-sandbox','--disable-gpu','--hide-scrollbars','--remote-debugging-port=0','--remote-allow-origins=*',`--user-data-dir=${profile}`,'--window-size=1440,1000','about:blank'], { stdio: ['ignore','ignore','pipe'] })
let log = ''; child.stderr.on('data', d => { log += d })
let endpoint
for (let i = 0; i < 100; i += 1) { const m = log.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { endpoint = m[1]; break } await new Promise(r => setTimeout(r, 100)) }
const port = new URL(endpoint).port
const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
const socket = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl)
await new Promise((res, rej) => { socket.onopen = res; socket.onerror = rej })
let id = 0; const pending = new Map()
socket.onmessage = e => { const msg = JSON.parse(e.data); if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result) } }
const cdp = (method, params = {}) => new Promise((res, rej) => { const rid = ++id; pending.set(rid, { resolve: res, reject: rej }); socket.send(JSON.stringify({ id: rid, method, params })) })
const evaluate = async expression => { const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r.result.value }
await cdp('Runtime.enable'); await cdp('Page.enable')
await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })
await cdp('Page.navigate', { url: 'https://deepseek-harness.partyplay.top/' })
await new Promise(r => setTimeout(r, 4000))
const state = await evaluate(`(() => {
  const track = document.querySelector('#carousel-track')
  const slides = [...(track?.querySelectorAll('.slide') ?? [])]
  const footer = document.querySelector('#footer-info')
  return {
    trackFlex: track ? getComputedStyle(track).display + '/' + getComputedStyle(track).flexDirection + '/' + getComputedStyle(track).flexWrap : null,
    slideTops: slides.slice(0, 3).map(s => Math.round(s.getBoundingClientRect().top)),
    slideWidths: slides.slice(0, 3).map(s => Math.round(s.getBoundingClientRect().width)),
    slides: slides.length, tabs: document.querySelectorAll('.topic-tab').length,
    transform: track?.style.transform,
    progress: document.querySelector('#progress-topic')?.textContent + ' ' + document.querySelector('#progress-count')?.textContent,
    icpText: footer?.textContent, icpHref: footer?.querySelector('a')?.href,
    desks: [...document.querySelectorAll('.desk')].map(d => d.dataset.platform + ':' + d.dataset.releaseState + ':' + (d.querySelector('.desk-badge')?.textContent ?? '')),
    latest: document.querySelector('#latest')?.textContent.slice(0, 80),
  }
})()`)
console.log('live state:', JSON.stringify(state, null, 2))
await evaluate(`window.NightCarousel?.togglePlaying(true); 1`)
await new Promise(r => setTimeout(r, 6500))
const after = await evaluate(`(() => ({ transform: document.querySelector('#carousel-track').style.transform, progress: document.querySelector('#progress-topic').textContent + ' ' + document.querySelector('#progress-count').textContent, tab: document.querySelector('.topic-tab.is-active .tab-name').textContent.trim() }))()`)
console.log('autoplay after 6.5s:', JSON.stringify(after))
const s = await cdp('Page.captureScreenshot', { format: 'png', fromSurface: true })
await fs.writeFile('/tmp/nc-live.png', Buffer.from(s.data, 'base64'))
socket.close(); child.kill('SIGTERM')
await fs.rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
