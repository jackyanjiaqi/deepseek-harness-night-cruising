import test from 'node:test'
import assert from 'node:assert/strict'
import {exchangeKey,sessionKey,seal,unseal,b64} from '../web/room/wire.js'

test('room frames authenticate the handshake, seat nonce, direction and sequence on either carrier',async()=>{
  const c=await exchangeKey(),b=await exchangeKey(),nonce=b64(crypto.getRandomValues(new Uint8Array(32)))
  const hello={nonce,epoch:'4',clientPub:c.pub,serverPub:b.pub,ticketId:'sample'}
  const player=await sessionKey(c.privateKey,b.pub,hello),host=await sessionKey(b.privateKey,c.pub,hello)
  const packet=await seal(player,nonce,1,'player',{action:'chat',message:'test'})
  assert.deepEqual(await unseal(host,packet,'player'),{action:'chat',message:'test'})
  await assert.rejects(unseal(host,packet,'room'))
  await assert.rejects(unseal(host,{...packet,seq:2},'player'))
  await assert.rejects(unseal(host,{...packet,nonce:'another'},'player'))
  const other=await sessionKey(b.privateKey,c.pub,{...hello,epoch:'5'})
  await assert.rejects(unseal(other,packet,'player'))
})
