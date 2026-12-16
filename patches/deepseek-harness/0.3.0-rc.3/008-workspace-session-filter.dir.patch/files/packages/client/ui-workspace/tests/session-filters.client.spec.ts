import { Context } from '@deepseek-ai/cordis'
import type { SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionFilters, type SessionFilterContribution } from '../src/client/session-filters.ts'

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

/** Minimal row facts the filter predicate receives. */
const row = (id: string): SessionSummary => ({
  id: SessionId(id),
  title: id,
  displayTitle: id,
  running: false,
  blank: false,
  updatedAt: 0,
  retainedBy: {},
})

function contribution(overrides: Partial<SessionFilterContribution> = {}): SessionFilterContribution {
  let active = false
  let available = true
  return {
    id: 'test.linked',
    label: () => 'Linked only',
    iconKey: 'test.icon',
    available: () => available,
    active: () => active,
    setActive: (next) => { active = next },
    matches: session => session.id === 'linked',
    ...overrides,
  }
}

describe('SessionFilters', () => {
  it('publishes registrations, hides unavailable contributions and combines active ones', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    const filters = new SessionFilters(ctx)
    const linked = contribution()
    filters.register(linked)
    filters.register(contribution({
      id: 'test.other',
      matches: session => session.id !== 'hidden',
    }))

    expect(filters.getSnapshot().map(entry => entry.id)).toEqual(['test.linked', 'test.other'])
    expect(filters.list().map(entry => entry.id)).toEqual(['test.linked', 'test.other'])
    expect(filters.match()).toBeUndefined()

    linked.setActive(true)
    filters.notify()
    const match = filters.match()
    expect(match?.(row('linked'))).toBe(true)
    expect(match?.(row('other'))).toBe(false)

    filters.toggle('test.other')
    expect(filters.getSnapshot().find(entry => entry.id === 'test.other')?.active()).toBe(true)
    expect(filters.match()?.(row('other'))).toBe(false)
    expect(filters.match()?.(row('linked'))).toBe(true)
  })

  it('drops an unavailable contribution from the matcher even while it is active', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    const filters = new SessionFilters(ctx)
    let available = true
    filters.register(contribution({
      active: () => true,
      available: () => available,
    }))
    expect(filters.match()?.(row('plain'))).toBe(false)
    available = false
    filters.notify()
    expect(filters.match()).toBeUndefined()
  })

  it('survives the Cordis service proxy used by plugin callers', () => {
    const ctx = new Context()
    contexts.push(ctx)
    new SessionFilters(ctx)
    const proxied = ctx.sessionFilters
    const off = proxied.register(contribution())
    expect(proxied.getSnapshot()).toHaveLength(1)
    proxied.toggle('test.linked')
    expect(proxied.getSnapshot()[0]?.active()).toBe(true)
    off()
    expect(proxied.getSnapshot()).toEqual([])
  })

  it('notifies subscribers and stops after disposal', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    const filters = new SessionFilters(ctx)
    const listener = vi.fn()
    const unsubscribe = filters.subscribe(listener)
    const off = filters.register(contribution())
    expect(listener).toHaveBeenCalled()
    listener.mockClear()
    off()
    expect(filters.getSnapshot()).toEqual([])
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
    listener.mockClear()
    filters.notify()
    expect(listener).not.toHaveBeenCalled()
  })

  it('subscribes to the plugin source and unsubscribes on disposal', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    const filters = new SessionFilters(ctx)
    const pluginUnsubscribe = vi.fn()
    let notifyRegistry: (() => void) | undefined
    const off = filters.register(contribution({
      subscribe: (listener) => {
        notifyRegistry = listener
        return pluginUnsubscribe
      },
    }))
    const hostListener = vi.fn()
    filters.subscribe(hostListener)
    hostListener.mockClear()
    notifyRegistry?.()
    expect(hostListener).toHaveBeenCalledTimes(1)
    off()
    expect(pluginUnsubscribe).toHaveBeenCalledTimes(1)
  })

  it('replaces a re-registered id so a plugin reload wins', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    const filters = new SessionFilters(ctx)
    const first = contribution()
    filters.register(first)
    let active = false
    const second = contribution({
      active: () => active,
      setActive: (next) => { active = next },
    })
    filters.register(second)
    expect(filters.getSnapshot()).toHaveLength(1)
    expect(filters.getSnapshot()[0]).toBe(second)
    expect(() => filters.register(contribution({ id: '' }))).toThrow(/non-empty id/)
  })
})
