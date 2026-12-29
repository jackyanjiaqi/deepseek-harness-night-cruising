import {connect} from 'node:net'
import {WebSocket,createWebSocketStream} from 'ws'
import {pipeline} from 'node:stream'
import {siteWebSocketOptions} from './site-tls.js'

// Pair only with the HTTPS server owned by the active game. The platform cannot
// supply a host, port, key or file path, and the inner TLS stream remains intact.
export function attachTunnel(client,frame){
  const room=client.room
  if(!room?.epoch || room.closed || room.suspended || frame.epoch!==room.epoch || frame.activityId!==room.activityId ||
    frame.roomId!==room.roomId || !/^[\w-]{43}$/.test(frame.pair))return
  const endpoint=room.server.address()
  if(!endpoint || !['127.0.0.1','0.0.0.0','::1','::'].includes(endpoint.address))return
  const url=new URL('/room-tunnel',client.config.origin)
  if(url.protocol==='https:')url.protocol='wss:'
  else if(url.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))url.protocol='ws:'
  else return
  const remote=new WebSocket(url,{...siteWebSocketOptions(client.config.settings?.tlsCertificate),
    perMessageDeflate:false,maxPayload:128*1024,handshakeTimeout:5000})
  const active=()=>room===client.room && !room.closed && !room.suspended && room.epoch===frame.epoch &&
    room.server.address()?.port===endpoint.port
  let stream
  const stop=()=>{clearTimeout(timer);stream?.destroy();remote.terminate()}
  const timer=setTimeout(stop,5000).unref()
  remote.on('error',stop).once('close',stop)
  remote.once('open',()=>{
    if(!active())return stop()
    stream=connect(endpoint.port,endpoint.family==='IPv6'?'::1':'127.0.0.1',()=>{
      if(!active() || remote.readyState!==WebSocket.OPEN)return stop()
      clearTimeout(timer)
      remote.send(JSON.stringify({pair:frame.pair}))
      const transport=createWebSocketStream(remote)
      async function* chunks(source){
        for await(const data of source){
          if(!active())return
          for(let i=0;i<data.length;i+=65536)yield data.subarray(i,i+65536)
        }
      }
      // Both legs pause on backpressure. A slow reader cannot turn a large
      // response into one websocket message or an unbounded write queue.
      pipeline(stream,chunks,transport,stop)
      pipeline(transport,chunks,stream,stop)
    })
    stream.on('error',stop).once('close',stop)
  })
}
