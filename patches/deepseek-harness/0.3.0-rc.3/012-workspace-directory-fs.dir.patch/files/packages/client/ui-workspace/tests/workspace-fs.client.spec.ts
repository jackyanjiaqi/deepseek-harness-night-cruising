// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createWorkspaceFsBridge, WORKSPACE_FS_BASE, WorkspaceFsUnavailable } from '../src/client/workspace-fs.ts'

const ok = (body: unknown): Response => new Response(JSON.stringify(body), {
  status: 200, headers: { 'content-type': 'application/json' },
})

afterEach(() => { vi.unstubAllGlobals() })

describe('workspace filesystem bridge', () => {
  it('reports unavailable when the health probe fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network') }))
    const bridge = createWorkspaceFsBridge()
    expect(bridge.available()).toBe(false)
    await expect(bridge.list('/srv', '/srv')).rejects.toBeInstanceOf(WorkspaceFsUnavailable)
  })

  it('answers probe() on its own, so a renderer can name the missing plugin', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network') }))
    const bridge = createWorkspaceFsBridge()
    expect(await bridge.probe()).toBe(false)
    expect(bridge.available()).toBe(false)
    vi.unstubAllGlobals()

    vi.stubGlobal('fetch', vi.fn(async () => ok({ ok: true, version: '0.1.0' })))
    const healthy = createWorkspaceFsBridge()
    expect(await healthy.probe()).toBe(true)
    expect(healthy.available()).toBe(true)
  })

  it('caches a successful probe and forwards the envelope', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.endsWith('/api/health')) return ok({ ok: true, version: '0.1.0' })
      if (url.includes('/api/list')) return ok({ ok: true, entries: [{ name: 'a', path: '/srv/a', type: 'directory' }] })
      throw new Error(`unexpected ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)
    const bridge = createWorkspaceFsBridge()
    await bridge.list('/srv', '/srv')
    expect(bridge.available()).toBe(true)
    // The probe runs once; later calls go straight to their own route.
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/api/health'))).toHaveLength(1)
    await bridge.list('/srv', '/srv')
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/api/health'))).toHaveLength(1)
    const listCall = fetchMock.mock.calls.find(([input]) => String(input).includes('/api/list'))
    expect(String(listCall?.[0])).toBe(`${WORKSPACE_FS_BASE}/api/list?root=%2Fsrv&path=%2Fsrv`)
  })

  it('surfaces a plugin error code as the rejection name', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.endsWith('/api/health')) return ok({ ok: true })
      return new Response(JSON.stringify({ ok: false, error: '越出了声明的根目录', code: 'nc-ws-fs/outside-root' }), { status: 403 })
    }))
    const bridge = createWorkspaceFsBridge()
    await expect(bridge.list('/srv', '/elsewhere')).rejects.toMatchObject({ name: 'nc-ws-fs/outside-root' })
  })

  it('turns a challenge into a needsConfirm result and spends the token on retry', async () => {
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/health')) return ok({ ok: true })
      if (url.endsWith('/api/remove')) {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>
        bodies.push(body)
        return bodies.length === 1
          ? ok({ ok: true, needsConfirm: true, entryCount: 3, token: 'tok-1', expiresIn: 120000 })
          : ok({ ok: true, removed: '/srv/games/levels' })
      }
      throw new Error(`unexpected ${url}`)
    }))
    const bridge = createWorkspaceFsBridge()
    const first = await bridge.remove('/srv', '/srv/games/levels')
    expect(first).toEqual({ needsConfirm: true, entryCount: 3, token: 'tok-1', expiresIn: 120000 })
    const second = await bridge.remove('/srv', '/srv/games/levels', 'tok-1')
    expect(second).toEqual({ removed: '/srv/games/levels' })
    expect(bodies[0]).toEqual({ root: '/srv', path: '/srv/games/levels' })
    expect(bodies[1]).toEqual({ root: '/srv', path: '/srv/games/levels', confirm: true, token: 'tok-1' })
  })

  it('returns the created path from mkdir', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/health')) return ok({ ok: true })
      expect(String(init?.body)).toBe(JSON.stringify({ root: '/srv', path: '/srv/games', name: 'round1' }))
      return ok({ ok: true, path: '/srv/games/round1' })
    }))
    const bridge = createWorkspaceFsBridge()
    await expect(bridge.mkdir('/srv', '/srv/games', 'round1')).resolves.toBe('/srv/games/round1')
  })
})
