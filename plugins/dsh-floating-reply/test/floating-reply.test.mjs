import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../index.js'

function createEnvironment() {
  let routeHandler = null
  let registeredTool = null
  let rejection = null
  const ctx = {
    get(name) {
      if (name === 'tools') return { register(tool) { registeredTool = tool; return () => {} } }
      if (name === 'webServer') return { register(spec) { routeHandler = spec.handler; return () => {} } }
      if (name === 'connection') return { requestRejection: () => rejection }
      return undefined
    },
    inject(_names, callback) {
      callback({
        get: ctx.get,
        effect(fn) { fn() },
      })
    },
  }
  apply(ctx)
  return {
    get route() { return routeHandler },
    get tool() { return registeredTool },
    setRejection(value) { rejection = value },
  }
}

function request(state) {
  const body = Buffer.from(JSON.stringify({ state }))
  return {
    url: '/floating-reply/api/state',
    method: 'POST',
    headers: {},
    async *[Symbol.asyncIterator]() { yield body },
  }
}

function response() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name] = value },
    end(value) { this.body = value },
  }
}

test('floating_reply_get returns synced reply and Q&A content', async () => {
  const env = createEnvironment()
  assert.equal(typeof env.route, 'function')
  assert.equal(env.tool.name, 'floating_reply_get')
  const replyRes = response()
  await env.route(request({
    'session-a': { messageId: 'm1', text: 'answer only' },
    'session-b': { messageId: 'm2', question: 'question?', text: 'answer' },
  }), replyRes)
  assert.equal(replyRes.statusCode, 200)
  assert.equal(await env.tool.execute({ sessionId: 'session-a' }), 'answer only')
  assert.equal(await env.tool.execute({ sessionId: 'session-b' }), 'question?\n\nanswer')
})

test('floating_reply_get rejects unknown sessions and unauthorized sync', async () => {
  const env = createEnvironment()
  await assert.rejects(() => env.tool.execute({ sessionId: 'missing' }), /no pinned floating reply/)
  env.setRejection(401)
  const res = response()
  await env.route(request({}), res)
  assert.equal(res.statusCode, 401)
})
