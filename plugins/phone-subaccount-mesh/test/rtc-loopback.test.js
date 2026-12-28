import test from 'node:test'
import assert from 'node:assert/strict'
import { DirectLink, rtcAvailable, drainTestLinks } from '../src/rtc.js'

test('DirectLink opens, sends, closes and reports onClose with the native WebRTC channel', { skip: !rtcAvailable }, async t => {
  let a, b
  const received = []
  const closed = []
  const apply = (target, packet) => { try { target?.apply(packet) } catch {} }
  a = new DirectLink('a', [], packet => apply(b, packet), message => received.push(message))
  b = new DirectLink('b', [], packet => apply(a, packet), message => received.push(message))
  b.onClose = () => closed.push('b')
  t.after(async () => {
    a?.close()
    b?.close()
    await drainTestLinks()
  })
  a.offer()
  let timer
  const opened = await Promise.race([
    Promise.all([a.waitOpen(), b.waitOpen()]).then(() => true),
    new Promise(resolve => { timer = setTimeout(() => resolve(false), 10000) }),
  ])
  clearTimeout(timer)
  assert.equal(opened, true)
  assert.equal(a.ready, true)
  assert.equal(b.ready, true)
  const sent = await a.send('hello-direct')
  assert.equal(sent, true)
  for (let i = 0; i < 100 && received.length === 0; i++) await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(received, ['hello-direct'])
  a.close()
  for (let i = 0; i < 100 && closed.length === 0; i++) await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(closed, ['b'])
  assert.equal(b.closed, true)
  assert.equal(await b.waitOpen(), undefined)
})

test('DirectLink waitOpen is cancellable without waiting for the channel', { skip: !rtcAvailable }, async t => {
  const link = new DirectLink('never-opened', [], () => {}, () => {})
  t.after(async () => { link.close(); await drainTestLinks() })
  const controller = new AbortController()
  const waiting = link.waitOpen(controller.signal)
  controller.abort()
  await assert.rejects(waiting, { code: 'cancelled' })
})
