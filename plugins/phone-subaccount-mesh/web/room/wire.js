// The room certificate authenticates both ECDH public keys in the handshake.
// AES-GCM binds each subsequent frame to its session, direction and sequence on either carrier.
const enc=new TextEncoder(),dec=new TextDecoder()
export function b64(buf){
  const data=new Uint8Array(buf),chunks=[]
  for(let i=0;i<data.length;i+=8192)chunks.push(String.fromCharCode(...data.subarray(i,i+8192)))
  return btoa(chunks.join('')).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
}
export const bytes=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0))
export function canonical(v){
  if(Array.isArray(v))return '['+v.map(canonical).join(',')+']'
  if(v && typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}'
  return JSON.stringify(v)
}
export async function exchangeKey(){
  const pair=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},false,['deriveBits'])
  return {privateKey:pair.privateKey,pub:b64(await crypto.subtle.exportKey('raw',pair.publicKey))}
}
export async function sessionKey(priv,pub,hello){
  const publicKey=await crypto.subtle.importKey('raw',bytes(pub),{name:'ECDH',namedCurve:'P-256'},false,[])
  const shared=await crypto.subtle.deriveBits({name:'ECDH',public:publicKey},priv,256)
  try{
    const material=await crypto.subtle.importKey('raw',shared,'HKDF',false,['deriveKey'])
    const context=enc.encode(canonical(['dsh-room/key/v1',hello]))
    return await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:bytes(hello.nonce),info:context},
      material,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  }finally{new Uint8Array(shared).fill(0)}
}
function params(nonce,seq,direction,iv){
  return {name:'AES-GCM',iv,additionalData:enc.encode(canonical(['dsh-room/frame/v1',nonce,seq,direction]))}
}
export async function seal(key,nonce,seq,direction,value){
  const iv=crypto.getRandomValues(new Uint8Array(12))
  return {nonce,seq,iv:b64(iv),data:b64(await crypto.subtle.encrypt(params(nonce,seq,direction,iv),key,enc.encode(JSON.stringify(value))))}
}
export async function unseal(key,frame,direction){
  if(!Number.isSafeInteger(frame.seq)||frame.seq<1)throw Error('invalid-frame')
  return JSON.parse(dec.decode(await crypto.subtle.decrypt(params(frame.nonce,frame.seq,direction,bytes(frame.iv)),key,bytes(frame.data))))
}
export async function verifyHello(contract,hello,sig,clientPub){
  const publicKey=await crypto.subtle.importKey('spki',bytes(contract.spki),{name:'ECDSA',namedCurve:'P-256'},false,['verify'])
  if(hello.ticketId!==contract.ticketId || hello.epoch!==contract.epoch || hello.certHash!==contract.certHash ||
     hello.clientPub!==clientPub || hello.until*1000<=Date.now() || !await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},publicKey,
       bytes(sig),enc.encode(canonical(['room/hello/v1',hello]))))throw Error('房间证书验证失败')
}

if(typeof window!=='undefined')window.ticketRoomWire={exchangeKey,sessionKey,seal,unseal,verifyHello}
