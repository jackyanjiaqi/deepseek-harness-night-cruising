#!/usr/bin/env node
/**
 * 扫码登录 E2E 用「假 dsh」HTTP 服务（不是 dsh 实现，仅模拟方案 E 需要的最小端点）：
 * - GET  /?token=<TOKEN>                  → 303 + Set-Cookie（模拟 launch token → owner Cookie）
 * - POST /api/account/getProfile          → JSON 信封 {ok, value:{status:'ready',value:{id,name,contact}}}
 * - POST /api/account/getState            → {status:'credential-stored'}
 * - GET  /account-mesh/api/state          → 最小 mesh 状态
 * - GET  /health                          → {ok:true}（联调自检）
 *
 * 用途：Flutter「扫一扫登录」模拟器 E2E 的可控对端（真实 dsh 验收实例可用时优先用真实实例）。
 * 默认监听 0.0.0.0:19878，手机通过 LAN 192.168.5.2:19878 访问。
 *
 * 用法：node docs/daily/20261129/flutter/e2e/mock-dsh-login-server.mjs [--port 19878] [--token login-e2e-token]
 */
import http from 'node:http'

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, cur, idx, arr) => {
    if (cur.startsWith('--')) acc.push([cur.slice(2), arr[idx + 1]])
    return acc
  }, []),
)
const port = Number(args.port ?? 19878)
const token = String(args.token ?? 'login-e2e-token')
const profile = {
  id: args.userId ?? 'user-scan-e2e-1',
  name: args.userName ?? '扫码测试账号',
  contact: 'scan-e2e@example.invalid',
}

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

// v13：按真实 dsh Remote HTTP 信封校验：payload 必须恰好是 { args: <plain object> }；
// account/getProfile 的 args = { client: {version, locale, timezoneOffsetSeconds} }，
// account/getState 的 args = {}。不合法时返回与 dsh gateway 相同的错误码（不让客户端"假成功"）。
function checkEnvelope(method, rpc) {
  const payload = rpc && typeof rpc.payload === 'object' && rpc.payload !== null ? rpc.payload : null
  const args = payload && typeof payload.args === 'object' && payload.args !== null ? payload.args : null
  const invalid = () => ({
    type: 'server-response',
    rpcId: rpc?.rpcId ?? 'unknown',
    result: {
      ok: false,
      error: {
        code: 'gateway/internal',
        message: 'Remote payload must contain exactly one plain-object args field',
      },
    },
  })
  if (rpc?.type !== 'client-request' || rpc?.method !== method) return invalid()
  if (!payload || Object.keys(payload).length !== 1 || !Object.hasOwn(payload, 'args')) return invalid()
  if (!args || Array.isArray(args)) return invalid()
  if (method === 'account/getProfile') {
    const client = args.client
    if (!client || typeof client !== 'object' || typeof client.version !== 'string'
      || typeof client.locale !== 'string' || typeof client.timezoneOffsetSeconds !== 'number'
      || Object.keys(args).length !== 1) {
      return invalid()
    }
  }
  if (method === 'account/getState' && Object.keys(args).length !== 0) return invalid()
  return null
}

function readBody(req) {
  return new Promise(resolve => {
    let raw = ''
    req.on('data', chunk => { raw += chunk })
    req.on('end', () => resolve(raw))
  })
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
  if (req.method === 'GET' && url.pathname === '/health') {
    return json(res, 200, { ok: true, name: 'mock-dsh-login', tokenParamAccepted: Boolean(url.searchParams.get('token')) })
  }
  if (req.method === 'GET' && url.pathname === '/') {
    if (url.searchParams.get('token') !== token) {
      return json(res, 401, { error: 'bad-token' })
    }
    res.writeHead(303, {
      location: '/',
      'set-cookie': 'dsh-auth=mock-owner-session; Path=/; HttpOnly',
    })
    return res.end()
  }
  if (req.method === 'POST' && url.pathname === '/api/account/getProfile') {
    void readBody(req).then(raw => {
      let rpc = null
      try { rpc = JSON.parse(raw) } catch {}
      const invalid = checkEnvelope('account/getProfile', rpc)
      if (invalid) return json(res, 200, invalid)
      return json(res, 200, {
        type: 'server-response',
        rpcId: rpc.rpcId,
        result: { ok: true, value: { status: 'ready', value: profile } },
      })
    })
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/account/getState') {
    void readBody(req).then(raw => {
      let rpc = null
      try { rpc = JSON.parse(raw) } catch {}
      const invalid = checkEnvelope('account/getState', rpc)
      if (invalid) return json(res, 200, invalid)
      return json(res, 200, {
        type: 'server-response',
        rpcId: rpc.rpcId,
        result: { ok: true, value: { status: 'credential-stored', owner: true } },
      })
    })
    return
  }
  if (req.method === 'GET' && url.pathname === '/account-mesh/api/state') {
    return json(res, 200, {
      status: 'ready',
      device: { id: 'mock-dsh-host', name: 'mock-dsh-login' },
      peers: [],
      channels: { lan: { announces: 0, replies: 0 }, tailnet: { probes: 0, replies: 0 } },
    })
  }
  return json(res, 404, { error: 'not-found', path: url.pathname })
})

server.listen(port, '0.0.0.0', () => {
  console.log(`[mock-dsh-login] listening on http://0.0.0.0:${port} (token=${token} profile=${profile.name})`)
})
