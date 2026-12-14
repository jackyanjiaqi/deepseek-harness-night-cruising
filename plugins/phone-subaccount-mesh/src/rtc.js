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

export class DirectLink {
  constructor(id,iceServers,signal,receive,label='subaccount-v1') {
    this.label=label
    this.pc = new native.PeerConnection(id,{iceServers})
    this.pc.onLocalDescription((sdp,kind) => signal({type:'description',sdp,kind}))
    this.pc.onLocalCandidate((candidate,mid) => signal({type:'candidate',candidate,mid}))
    this.pc.onDataChannel(channel => this.attach(channel))
    this.receive = receive
    this.candidates = []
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
  close() {
    if (this.closed) return
    this.closed = true
    if (this.channel) this.channel.close()
    this.pc.close()
  }
}
