import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { makePair, waitFor, deferred } from '../../phone-subaccount-mesh/test/helpers.js'
import { problem } from '../../phone-subaccount-mesh/src/identity.js'
import { createShareService } from '../src/share.js'
import { SharePolicy } from '../src/share-policy.js'

test('removing an allowedSubIds grant aborts an active omlx stream and rejects new opens', async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'nc-omlx-revoke-subid-'))
  const pair = makePair()
  const hold = deferred()
  const policy = new SharePolicy({
    dataDir,
    onSubIdRevoke: subId => pair.hubA.closeSubId(subId, problem(403, 'sharing-revoked')),
  })
  let handlerCalls = 0
  const omlx = {
    async handle({ signal }) {
      handlerCalls++
      return {
        status: 200, headers: { 'content-type': 'text/plain' },
        body: (async function* () {
          await new Promise(resolve => {
            hold.promise.then(resolve)
            signal.addEventListener('abort', resolve, { once: true })
          })
          if (!signal.aborted) yield Buffer.from('still-running')
        })(),
      }
    },
  }
  const dispose = pair.hubA.register(createShareService({ getOmlx: () => omlx, policy }))
  t.after(async () => {
    hold.resolve()
    dispose()
    pair.hubA.closeAll()
    pair.hubB.closeAll()
    await rm(dataDir, { recursive: true, force: true })
  })
  await policy.setEnabled(true)
  await policy.allowSubId('sa_b')
  assert.equal(policy.allows(pair.peerB), true)
  const stream = await pair.hubB.open(pair.peerA.peerId, 'omlx', { method: 'GET', path: '/v1/models' })
  assert.equal(stream.status, 200)
  const reading = stream.body[Symbol.asyncIterator]().next()
  const rejected = assert.rejects(reading, { code: 'sharing-revoked' })
  await waitFor(() => handlerCalls === 1)
  assert.equal(pair.hubA.incoming.size, 1)
  await policy.disallowSubId('sa_b')
  await rejected
  await waitFor(() => pair.hubA.incoming.size === 0)
  await assert.rejects(
    pair.hubB.open(pair.peerA.peerId, 'omlx', { method: 'GET', path: '/v1/models' }),
    { code: 'forbidden' },
  )
  assert.equal(policy.allows(pair.peerB), false)
})
