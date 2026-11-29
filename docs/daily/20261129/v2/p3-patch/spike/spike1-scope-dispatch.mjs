/**
 * Spike 1（research-04 §G.1）：root 级 ctx.on('approval/request') 能否收到
 * agent-scoped waterfall 分发？prepend 是否生效？next() 委托语义？
 *
 * 使用真实运行库：@deepseek-ai/cordis 4.1.0 + @deepseek-ai/dsh-scope 0.2.2-rc.5
 * （从已安装 DSH app.asar 中抽出，与运行中的 dsh 完全同版本）。
 */
import { Context } from '@deepseek-ai/cordis'
import { createScope, scopeTarget, scopeOf } from '@deepseek-ai/dsh-scope'

const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`) }

const root = new Context()
const order = []
const seen = { root: 0, rootPrepended: 0, agentA: 0, agentB: 0 }

// 1) root 普通监听器（模拟 phone-approval 的 observer，normal 注册）
root.on('approval/request', async (req, next) => {
  order.push('root')
  seen.root++
  return next()
})
// 2) root prepend 监听器（phone-approval 计划用 prepend 保证先于 api-remotes 转发器）
root.on('approval/request', async (req, next) => {
  order.push('rootPrepended')
  seen.rootPrepended++
  return next()
}, { prepend: true })
// 3) 两个 agent scope 的监听器
const agentAKernel = {}
const agentABase = {}
const agentA = createScope(root, agentAKernel)
agentA.ctx.on('approval/request', async (req, next) => {
  order.push('agentA')
  seen.agentA++
  return next()
})
const agentB = createScope(root, {})
agentB.ctx.on('approval/request', async (req, next) => {
  order.push('agentB')
  seen.agentB++
  return next()
})

// 4) 模拟 ApprovalService 的分发：ctx.waterfall(scopeTarget(req.agent, req.agent), 'approval/request', req, fallback)
const req = { agent: { id: 'agent-a' }, toolName: 'bash', callId: 'call-1', reason: 'needs approval' }
const outcome = await root.waterfall(scopeTarget(agentABase, agentAKernel), 'approval/request', req, async () => {
  order.push('fallback')
  return 'allowed-once'
})

check('untagged root listener receives agent-scoped waterfall dispatch', seen.root >= 1, `seen=${seen.root}`)
check('prepend listener runs before normal listener', order.indexOf('rootPrepended') < order.indexOf('root'), `order=${order.join('>')}`)
check('matching agent-scoped listener receives its own dispatch', seen.agentA === 1, `seen=${seen.agentA}`)
check('other agent-scoped listener does NOT receive dispatch', seen.agentB === 0, `seen=${seen.agentB}`)
check('next() delegation reaches fallback and returns its outcome', outcome === 'allowed-once', `outcome=${outcome}`)
check('dispatch key tag read via scopeOf', scopeOf(agentA.ctx) !== undefined)

// 5) 反向证明：把监听器放在 dispatch key 的「子 scope」不会被收到（事件只向上流动）
const childKernel = {}
const childScope = createScope(root, childKernel, { parent: agentAKernel })
childScope.ctx.on('approval/request', async (req, next) => { order.push('child'); return next() })
order.length = 0
const outcome2 = await root.waterfall(scopeTarget({}, agentAKernel), 'approval/request', req, async () => 'unavailable')
check('descendant-scope listener is excluded from ancestor dispatch', !order.includes('child'), `order=${order.join('>')}`)
check('no answerer -> fallback unavailable (fail-closed)', outcome2 === 'unavailable')

// 6) 观察者只观察不回答（调用 next）时，下游仍拿到结果；随后仍能返回自己的值（拦截能力）
order.length = 0
const outcome3 = await root.waterfall(scopeTarget({}, agentAKernel), 'approval/request', req, async () => 'rejected')
check('observer(next) does not change downstream outcome', outcome3 === 'rejected', `outcome=${outcome3}`)

await agentA.dispose(); await agentB.dispose(); await childScope.dispose()
const failed = results.filter(r => !r.ok)
console.log(`\nRESULT ${results.length - failed.length}/${results.length} PASS`)
process.exitCode = failed.length === 0 ? 0 : 1
