// ICE candidates and SDP travel inside authenticated encrypted signalling frames.
// Share one node-datachannel instance process-wide: a second dlopen of the native
// addon cancels its ThreadSafeFunctions and its PeerConnections stay silent
// (account-mesh uses the same library).
const SHARED_NDC = Symbol.for('dsh.node-datachannel')
let native
try {
  native = globalThis[SHARED_NDC] ?? (globalThis[SHARED_NDC] = (await import('node-datachannel')).default)
} catch {}
export const rtcAvailable = Boolean(native?.PeerConnection)

// Only isolated acceptance processes may tear down the shared native addon.
const closing = new Set()
export async function drainTestLinks() {
  while (closing.size) await Promise.all([...closing])
  await new Promise(done=>setImmediate(done))
  native?.cleanup()
}

import { problem } from './identity.js'

export class DirectLink {
  constructor(id,iceServers,signal,receive,label='subaccount-v1') {
    this.label=label
    this.pc = new native.PeerConnection(id,{iceServers})
    this.pc.onLocalDescription((sdp,kind) => signal({type:'description',sdp,kind}))
    this.pc.onLocalCandidate((candidate,mid) => signal({type:'candidate',candidate,mid}))
    this.pc.onDataChannel(channel => this.attach(channel))
    this.receive = receive
    this.candidates = []
    this.closed = false
    this.openState = Promise.withResolvers()
    this.openState.promise.catch(()=>{})
    this.lowWatermark = 64 * 1024
    this.onClose = null
    this.drainWaiters = []
  }
  attach(channel) {
    const finished = Promise.withResolvers()
    closing.add(finished.promise)
    channel.onClosed(()=>{
      closing.delete(finished.promise)
      finished.resolve()
      if (channel === this.channel) this.close()
    })
    if (this.closed || this.channel || channel.getLabel() !== this.label) { channel.close(); return }
    this.channel = channel
    channel.onMessage(msg => { if (typeof msg === 'string') this.receive(msg) })
    channel.onError(()=>this.close())
    channel.onOpen(()=>this.openState.resolve())
    channel.onBufferedAmountLow(()=>this.settleDrain())
    if (channel.isOpen()) this.openState.resolve()
  }
  offer() { this.attach(this.pc.createDataChannel(this.label)) }
  apply(packet) {
    if (packet.type === 'description' && ['offer','answer'].includes(packet.kind) && typeof packet.sdp === 'string') {
      this.pc.setRemoteDescription(packet.sdp,packet.kind)
      for (const [candidate,mid] of this.candidates) this.pc.addRemoteCandidate(candidate,mid)
      this.candidates = []
    } else if (packet.type === 'candidate' && typeof packet.candidate === 'string' && typeof packet.mid === 'string') {
      if (this.pc.remoteDescription()) this.pc.addRemoteCandidate(packet.candidate,packet.mid)
      else if (this.candidates.length < 64) this.candidates.push([packet.candidate,packet.mid])
    }
  }
  get ready() { return !this.closed && this.channel?.isOpen() }
  async waitOpen(signal) {
    if (signal?.aborted) throw problem(499,'cancelled')
    if (!signal) return await this.openState.promise
    return await new Promise((resolve,reject)=>{
      const onAbort = () => reject(problem(499,'cancelled'))
      signal.addEventListener('abort', onAbort, { once: true })
      this.openState.promise.then(
        value => { signal.removeEventListener('abort', onAbort); resolve(value) },
        error => { signal.removeEventListener('abort', onAbort); reject(error) },
      )
    })
  }
  settleDrain() {
    for (const waiter of this.drainWaiters.splice(0)) waiter.resolve()
  }
  async send(text, signal) {
    if (signal?.aborted) throw problem(499,'cancelled')
    if (!this.channel?.isOpen()) return false
    const channel = this.channel
    while (channel.bufferedAmount() > this.lowWatermark) {
      if (this.closed) return false
      if (signal?.aborted) throw problem(499,'cancelled')
      await new Promise((resolve,reject)=>{
        const waiter = { resolve: null, reject: null }
        const onAbort = () => {
          this.drainWaiters = this.drainWaiters.filter(w => w !== waiter)
          reject(problem(499,'cancelled'))
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        waiter.resolve = () => { signal?.removeEventListener('abort', onAbort); resolve() }
        waiter.reject = error => { signal?.removeEventListener('abort', onAbort); reject(error) }
        this.drainWaiters.push(waiter)
      })
    }
    if (signal?.aborted) throw problem(499,'cancelled')
    return channel.sendMessage(text)
  }
  close() {
    if (this.closed) return
    this.closed = true
    this.onClose?.()
    this.openState.reject(problem(503,'link-closed'))
    for (const waiter of this.drainWaiters.splice(0)) waiter.reject(problem(503,'link-closed'))
    if (this.channel) this.channel.close()
    this.pc.close()
  }
}
