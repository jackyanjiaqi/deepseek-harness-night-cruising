import {connect} from 'node:net'
import {WebSocket} from 'undici'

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
  const remote=new WebSocket(url,{dispatcher:client.config.dispatcher})
  remote.binaryType='arraybuffer'
  let stream
  const stop=()=>{clearTimeout(timer);stream?.destroy();remote.close()}
  const timer=setTimeout(stop,5000).unref()
  remote.onclose=remote.onerror=stop
  remote.onopen=()=>{
    if(room!==client.room || room.closed || room.suspended || room.epoch!==frame.epoch)return stop()
    stream=connect(endpoint.port,endpoint.family==='IPv6'?'::1':'127.0.0.1',()=>{
      if(room!==client.room || room.closed || room.server.address()?.port!==endpoint.port || remote.readyState!==WebSocket.OPEN)return stop()
      clearTimeout(timer)
      remote.send(JSON.stringify({pair:frame.pair}))
    })
    stream.on('error',stop).on('close',stop)
    stream.on('data',data=>{
      if(remote.readyState!==WebSocket.OPEN || remote.bufferedAmount>1048576)return stop()
      remote.send(data)
    })
  }
  remote.onmessage=({data})=>{
    if(!stream || !(data instanceof ArrayBuffer) || stream.writableLength>1048576 || client.room!==room || room.closed || room.suspended)return stop()
    stream.write(Buffer.from(data))
  }
}
