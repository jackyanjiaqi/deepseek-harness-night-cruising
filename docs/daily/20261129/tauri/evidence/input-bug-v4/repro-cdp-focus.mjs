import { execFileSync } from 'node:child_process'
const sh = (cmd) => execFileSync('bash', ['-lc', cmd], { encoding: 'utf8' }).trim()
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const unix = sh('adb shell cat /proc/net/unix')
const socket = [...unix.matchAll(/@?(webview_devtools_remote_\d+)/g)].map(m => m[1])[0]
sh(`adb forward tcp:9222 localabstract:${socket} 2>/dev/null || true`)
const targets = await (await fetch('http://127.0.0.1:9222/json')).json()
const page = targets.find(t => t.type === 'page')
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }) })
let id = 1; const pending = new Map()
ws.addEventListener('message', (e) => { try { const f = JSON.parse(e.data); if (f.id && pending.has(f.id)) { pending.get(f.id)(f); pending.delete(f.id) } } catch {} })
const call = (method, params={}) => new Promise((res, rej) => { const i = id++; pending.set(i, r => res(r.result)); ws.send(JSON.stringify({ id: i, method, params })); setTimeout(() => { if (pending.has(i)) { pending.delete(i); rej(new Error('timeout '+method)) } }, 8000) })
const ev = async (expr) => { const r = await call('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true }); return r?.result?.value }
const ime = () => sh(`adb shell dumpsys input_method | grep -E 'mInputShown' | head -1`).trim()
async function testPage(pageName, selector) {
  await ev(`window.NCApp.showPage('${pageName}'); 'ok'`); await sleep(1200)
  const info = JSON.parse(await ev(`JSON.stringify((()=>{const el=document.querySelector('${selector}'); if(!el) return null; el.scrollIntoView({block:'center'}); const r=el.getBoundingClientRect(); return {cx:r.x+r.width/2, cy:r.y+r.height/2, id:el.id}})())`))
  if (!info) { console.log(`${pageName}: selector not found`); return }
  await sleep(400)
  await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: info.cx, y: info.cy }] })
  await sleep(50)
  await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await sleep(700)
  const immediate = await ev('document.activeElement && document.activeElement.id')
  const ime1 = ime()
  await sleep(3500)  // 跨过 1.5-2s 轮询
  const later = await ev('document.activeElement && document.activeElement.id')
  const ime2 = ime()
  const exists = await ev(`!!document.querySelector('${selector}')`)
  console.log(`${pageName} [${selector}]: immediateActive=${JSON.stringify(immediate)} imeNow=${ime1} => after3.5s laterActive=${JSON.stringify(later)} imeLater=${ime2} elementStillExists=${exists}`)
}
await testPage('settings', '#set-base-url')
await testPage('mesh', '#mesh-static-peers')
await testPage('vault', '#vault-root-input')
await testPage('approvals', '#approval-url')
ws.close()
