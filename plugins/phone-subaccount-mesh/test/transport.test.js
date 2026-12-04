import assert from 'node:assert/strict'
import {generateKeyPairSync} from 'node:crypto'
import {test} from 'node:test'
import {frameCrypto} from '../src/channel.js'
import {encodedKey} from '../src/identity.js'
import {NetworkClient} from '../src/network.js'

for (const result of ['refused', 'closed during send']) {
  test('relay receives the original message when a direct channel is ' + result, async () => {
    const sender = new NetworkClient({}, {peerId:'a'})
    sender.ephemeral = generateKeyPairSync('x25519')
    sender.presence = {peerId:'a', challenge:'a1', xpk:encodedKey(sender.ephemeral.publicKey)}
    const recipient = generateKeyPairSync('x25519')
    const peer = {peerId:'b', challenge:'b1', xpk:encodedKey(recipient.publicKey)}
    sender.permitted = async peerId => {
      assert.equal(peerId, peer.peerId)
      return peer
    }
    let closed = false
    sender.links.set(peer.peerId, {challenge:peer.challenge, link:{
      ready:true, close() { closed = true },
      channel:{sendMessage() {
        if (result === 'refused') return false
        throw Error('channel closed')
      }}
    }})
    const frames = []
    sender.ws = {send: data => frames.push(JSON.parse(data))}
    const receipt = await sender.send(peer.peerId, 'hello')
    assert.equal(receipt.transport, 'relay')
    assert.equal(closed, result === 'closed during send')
    assert.equal(frames.length, 1)
    const {seq,ciphertext} = frames[0]
    const clear = frameCrypto(recipient.privateKey, sender.presence, sender.presence, peer, seq, 'relay').decrypt(ciphertext)
    assert.deepEqual(clear, {id:receipt.id, type:'message', text:'hello'})
  })
}
