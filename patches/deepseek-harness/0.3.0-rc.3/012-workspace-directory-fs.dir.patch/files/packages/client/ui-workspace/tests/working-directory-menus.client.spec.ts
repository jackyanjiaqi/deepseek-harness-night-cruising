// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { MenuContribution } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import { QUICK_ACTION_STORE_KEY, registerWorkingDirectoryMenus, type WorkingDirectoryMenuHost } from '../src/client/working-directory-menus.ts'
import type { DirectoryNode } from '../src/client/directory-tree.ts'
import type { WorkingDirectoryRecord } from '../src/client/working-directories.ts'
import type { WorkspaceFsBridge } from '../src/client/workspace-fs.ts'
import type { RowToast } from '../src/client/contract/slots.ts'

const node = (path: string, kind: DirectoryNode['kind'], children: DirectoryNode[] = []): DirectoryNode => ({
  kind, path, label: path.split('/').at(-1) ?? path, chain: [{ path, name: path.split('/').at(-1) ?? path }],
  workspaceId: undefined, sessionCount: 0, expanded: false, containsCurrent: false, depth: 0, children,
})

const record = (path: string, pierceRelative = false): WorkingDirectoryRecord => ({
  id: `wd-${path}`, path, title: '', createdAt: '2026-12-07T00:00:00.000Z', pierceRelative,
})

interface Resolved { readonly id: string; readonly label: string; readonly marked?: boolean }

type Contribution = MenuContribution<'workingDirectory'>
type TargetValue = NonNullable<Contribution['resolve']> extends (value: infer V, signal: AbortSignal) => unknown ? V : never

const unavailableFs: WorkspaceFsBridge = {
  available: () => false,
  list: async () => [],
  mkdir: async () => { throw new Error('unavailable') },
  remove: async () => { throw new Error('unavailable') },
}

function harness(nodes: readonly DirectoryNode[], roots: readonly string[], records: readonly WorkingDirectoryRecord[] = [], filesystem: WorkspaceFsBridge = unavailableFs) {
  // The quick-action memory is one global browser-local record; each harness
  // starts from a clean slate so cases stay independent.
  localStorage.removeItem(QUICK_ACTION_STORE_KEY)
  const contributions = new Map<string, Contribution>()
  const expanded: Record<string, boolean> = {}
  const pierced: [string, boolean][] = []
  const removed: string[] = []
  const added: [string, string][] = []
  const notices: RowToast[] = []
  const chainTargets: [string, string | undefined][] = []
  const requests: { action: 'mkdir' | 'mkdir-session' | 'remove'; path: string; root: string; displayTitle: string }[] = []
  // The menu reads expansion through the node list, so project the recorded
  // expansion onto a copy the way the live browser does.
  const project = (list: readonly DirectoryNode[]): DirectoryNode[] => list.map(item => ({
    ...item, expanded: expanded[item.path] === true, children: project(item.children),
  }))
  const host: WorkingDirectoryMenuHost = {
    nodes: () => project(nodes),
    roots: () => roots,
    registry: () => ({ version: 1, directories: records, expansion: {} }),
    setExpandedPaths: entries => { Object.assign(expanded, entries) },
    removeWorkingDirectory: path => { removed.push(path) },
    addWorkingDirectory: (path, title) => { added.push([path, title]) },
    notify: toast => { notices.push(toast) },
    setChainTarget: (rowPath, levelPath) => { chainTargets.push([rowPath, levelPath]) },
    setPierce: (path, value) => { pierced.push([path, value]) },
    filesystem,
    requestDirectoryAction: (action, path, root, displayTitle) => { requests.push({ action, path, root, displayTitle }) },
    requestDirectorySession: (path, root, displayTitle) => { requests.push({ action: 'mkdir-session', path, root, displayTitle }) },
    localize: key => key,
  }
  const ctx = {
    effect: (run: () => (() => void)) => run(),
    contextMenus: {
      register: (contribution: Contribution) => {
        contributions.set(contribution.id, contribution)
        return () => { contributions.delete(contribution.id) }
      },
    },
  } as never
  const handle = registerWorkingDirectoryMenus(ctx, host)
  const resolve = async (id: string, value: TargetValue): Promise<readonly Resolved[]> =>
    (await contributions.get(id)?.resolve(value, new AbortController().signal)) as readonly Resolved[]
  return { contributions, host, expanded, pierced, removed, added, notices, chainTargets, requests, resolve, quickAction: handle.quickAction }
}

const directoryValue = { path: '/srv/games', displayTitle: 'games', kind: 'real' as const, root: '/srv/games', hasHigherRoot: true }
const nestedValue = { path: '/srv/games/levels', displayTitle: 'levels', kind: 'virtual' as const, root: '/srv/games', hasHigherRoot: true }

describe('working directory menus', () => {
  it('offers the compound create action and keeps it out of the quick memory', async () => {
    const present: WorkspaceFsBridge = {
      available: () => true,
      list: async () => [],
      mkdir: async () => '/created',
      remove: async () => ({ removed: '/removed' }),
    }
    const b = harness([node('/srv/games', 'real')], ['/srv/games'], [], present)
    const actions = await b.resolve('nc-wd.create', directoryValue)
    expect(actions.map(action => action.id)).toEqual(['nc-wd.new-subdir', 'nc-wd.new-subdir-session'])
    actions[1]!.run?.()
    expect(b.requests).toEqual([{ action: 'mkdir-session', path: '/srv/games', root: '/srv/games', displayTitle: 'games' }])
    // The compound action never becomes the remembered quick action.
    expect(b.quickAction.getSnapshot()).toBeNull()
  })

  it('records the remembered quick action for the tail icon to read', async () => {
    const b = harness([node('/srv/games', 'real', [node('/srv/games/levels', 'virtual')])], ['/srv/games'])
    expect(b.quickAction.getSnapshot()).toBeNull()
    const actions = await b.resolve('nc-wd.expand', directoryValue)
    actions[0]!.run?.()
    expect(b.quickAction.getSnapshot()).toBe('nc-wd.expand-all')
  })

  it('lists the chain levels and retargets the row, clearing the override on the last level', async () => {
    const b = harness([node('/srv/a/b', 'virtual')], ['/srv'])
    const chain = [
      { path: '/srv', name: 'srv' },
      { path: '/srv/a', name: 'a' },
      { path: '/srv/a/b', name: 'b' },
    ]
    const value = { ...directoryValue, path: '/srv/a/b', displayTitle: 'b', chain }
    const actions = await b.resolve('nc-wd.chain', value)
    expect(actions.map(action => action.id)).toEqual(['nc-wd.chain-level-0', 'nc-wd.chain-level-1', 'nc-wd.chain-level-2'])
    // The row's current action target is the marked level.
    expect(actions.map(action => action.marked)).toEqual([false, false, true])
    actions[1]!.run?.()
    expect(b.chainTargets).toEqual([['/srv/a/b', '/srv/a']])
    actions[2]!.run?.()
    expect(b.chainTargets).toEqual([['/srv/a/b', '/srv/a'], ['/srv/a/b', undefined]])

    // A single-level row has nothing to choose between.
    expect(await b.resolve('nc-wd.chain', { ...directoryValue, chain: [{ path: '/srv', name: 'srv' }] })).toEqual([])
    expect(await b.resolve('nc-wd.chain', directoryValue)).toEqual([])
  })

  it('serves the directory rules through the workspace target for a registered path', async () => {
    // A path that is BOTH a Workspace and a working directory keeps the official
    // Workspace row, so its directory rules are registered under the workspace
    // target too and resolve only for registered paths.
    const both = harness([node('/srv/games', 'real', [node('/srv/games/levels', 'virtual')])], ['/srv/games'])
    const registered = await both.resolve('nc-wd.expand:workspace', { path: '/srv/games', displayTitle: 'games' })
    expect(registered.map(action => action.id)).toEqual(['nc-wd.expand-all', 'nc-wd.expand-dirs'])

    // A plain Workspace (not registered) gets no directory rules.
    const plain = harness([], [])
    expect(await plain.resolve('nc-wd.expand:workspace', { path: '/projects/alpha', displayTitle: 'alpha' })).toEqual([])
  })

  it('offers the conversion only for a Workspace that is not already a working directory', async () => {
    const plain = harness([], [])
    const offered = await plain.resolve('nc-wd.convert', { path: '/projects/alpha', displayTitle: 'alpha' })
    expect(offered.map(action => action.id)).toEqual(['nc-wd.convert-to-working-directory'])
    offered[0]!.run?.()
    expect(plain.added).toEqual([['/projects/alpha', 'alpha']])
    expect(plain.notices).toEqual([{ kind: 'workingDirectoryAdded', path: '/projects/alpha', converted: true }])

    // A path that is already registered has nothing left to convert.
    const registered = harness([], ['/projects/alpha'])
    expect(await registered.resolve('nc-wd.convert', { path: '/projects/alpha', displayTitle: 'alpha' })).toEqual([])
  })


  it('offers the expand sweep only for a node with children', async () => {
    const leaf = harness([node('/srv/games', 'real')], ['/srv/games'])
    expect(await leaf.resolve('nc-wd.expand', directoryValue)).toEqual([])
    const branch = harness([node('/srv/games', 'real', [node('/srv/games/levels', 'virtual')])], ['/srv/games'])
    const actions = await branch.resolve('nc-wd.expand', directoryValue)
    expect(actions.map(action => action.id)).toEqual(['nc-wd.expand-all', 'nc-wd.expand-dirs'])
    // No row carries the framework's trailing check; the quick marker is the
    // label suffix instead (design doc 07 §4 rule 2).
    expect(actions.every(action => action.marked === undefined)).toBe(true)
    actions[0]?.run?.()
    expect(branch.expanded).toEqual({ '/srv/games': true, '/srv/games/levels': true })
  })

  it('collapses a fully expanded subtree back down', async () => {
    const branch = harness([node('/srv/games', 'real', [node('/srv/games/levels', 'virtual', [node('/srv/games/levels/round1', 'virtual')])])],
      ['/srv/games'])
    branch.expanded['/srv/games'] = true
    branch.expanded['/srv/games/levels'] = true
    branch.expanded['/srv/games/levels/round1'] = true
    const actions = await branch.resolve('nc-wd.expand', directoryValue)
    actions[0]?.run?.()
    expect(branch.expanded).toEqual({ '/srv/games': false, '/srv/games/levels': false, '/srv/games/levels/round1': false })
  })

  it('hides the relative and pierce actions when there is no root or no higher root', async () => {
    const alone = harness([node('/srv/games', 'real')], [], [])
    const actions = await alone.resolve('nc-wd.paths', { ...directoryValue, root: undefined, hasHigherRoot: false })
    expect(actions.map(action => action.id)).toEqual(['nc-wd.copy-absolute'])
    const nested = harness([node('/srv/games/levels', 'virtual')], ['/srv', '/srv/games'], [record('/srv'), record('/srv/games')])
    const deeper = await nested.resolve('nc-wd.paths', nestedValue)
    expect(deeper.map(action => action.id)).toEqual(['nc-wd.copy-absolute', 'nc-wd.copy-relative', 'nc-wd.pierce-relative'])
  })

  it('only offers the registration removal for a real working directory', async () => {
    const real = harness([node('/srv/games', 'real')], ['/srv/games'], [record('/srv/games')])
    const actions = await real.resolve('nc-wd.remove', directoryValue)
    expect(actions.map(action => action.id)).toEqual(['nc-wd.remove-working-directory'])
    actions[0]?.run?.()
    expect(real.removed).toEqual(['/srv/games'])
    const virtual = harness([node('/srv/games/levels', 'virtual')], ['/srv/games'], [record('/srv/games')])
    expect(await virtual.resolve('nc-wd.remove', { ...directoryValue, path: '/srv/games/levels', kind: 'virtual' })).toEqual([])
  })

  it('toggles piercing on the nearest registered root', async () => {
    const nested = harness([node('/srv/games/levels', 'virtual')], ['/srv', '/srv/games'], [record('/srv'), record('/srv/games')])
    const actions = await nested.resolve('nc-wd.paths', nestedValue)
    actions.find(action => action.id === 'nc-wd.pierce-relative')?.run?.()
    expect(nested.pierced).toEqual([['/srv/games', true]])
    const already = harness([node('/srv/games/levels', 'virtual')], ['/srv', '/srv/games'], [record('/srv'), record('/srv/games', true)])
    const again = await already.resolve('nc-wd.paths', nestedValue)
    again.find(action => action.id === 'nc-wd.pierce-relative')?.run?.()
    expect(already.pierced).toEqual([['/srv/games', false]])
  })

  it('hides the plugin-backed actions while the filesystem bridge is unavailable', async () => {
    const branch = harness([node('/srv/games', 'virtual', [node('/srv/games/levels', 'virtual')])], ['/srv/games'])
    expect(await branch.resolve('nc-wd.create', directoryValue)).toEqual([])
    expect(await branch.resolve('nc-wd.delete', directoryValue)).toEqual([])
  })

  it('offers subdirectory creation and only session-free physical deletion', async () => {
    const present: WorkspaceFsBridge = {
      available: () => true,
      list: async () => [],
      mkdir: async () => '/created',
      remove: async () => ({ removed: '/removed' }),
    }
    const branch = harness([node('/srv/games', 'virtual', [node('/srv/games/levels', 'virtual')])], ['/srv/games'], [], present)
    expect((await branch.resolve('nc-wd.create', directoryValue)).map(action => action.id))
      .toEqual(['nc-wd.new-subdir', 'nc-wd.new-subdir-session'])
    // A row that holds Sessions keeps its directory; only a session-free row is offered.
    expect(await branch.resolve('nc-wd.delete', directoryValue)).toEqual([])
    const empty = harness([node('/srv/games', 'virtual', [node('/srv/games/levels', 'virtual')])], ['/srv/games'], [], present)
    expect((await empty.resolve('nc-wd.delete', nestedValue)).map(action => action.id)).toEqual(['nc-wd.delete-child'])
    // A registered working directory is removed through its own action, not this one.
    const real = harness([node('/srv/games', 'real')], ['/srv/games'], [record('/srv/games')], present)
    expect(await real.resolve('nc-wd.delete', directoryValue)).toEqual([])
  })

  it('routes both plugin-backed actions through the dialog request', async () => {
    const present: WorkspaceFsBridge = {
      available: () => true,
      list: async () => [],
      mkdir: async () => '/created',
      remove: async () => ({ removed: '/removed' }),
    }
    const branch = harness([node('/srv/games', 'virtual', [node('/srv/games/levels', 'virtual')])], ['/srv/games'], [], present)
    ;(await branch.resolve('nc-wd.create', directoryValue))[0]?.run?.()
    ;(await branch.resolve('nc-wd.delete', nestedValue))[0]?.run?.()
    expect(branch.requests).toEqual([
      { action: 'mkdir', path: '/srv/games', root: '/srv/games', displayTitle: 'games' },
      { action: 'remove', path: '/srv/games/levels', root: '/srv/games', displayTitle: 'levels' },
    ])
  })

  it('offers no quick item until an action has been remembered', async () => {
    const branch = harness([node('/srv/games', 'real', [node('/srv/games/levels', 'virtual')])], ['/srv/games'])
    expect(await branch.resolve('nc-wd.quick', directoryValue)).toEqual([])
  })

  it('marks the remembered action and re-offers it through the tail item', async () => {
    const branch = harness([node('/srv/games', 'real', [node('/srv/games/levels', 'virtual')])], ['/srv/games'])
    const expand = await branch.resolve('nc-wd.expand', directoryValue)
    expand.find(action => action.id === 'nc-wd.expand-dirs')?.run?.()
    const after = await branch.resolve('nc-wd.expand', directoryValue)
    // The remembered row carries the "quick" suffix; the other does not.
    expect(after.find(action => action.id === 'nc-wd.expand-dirs')?.label).toBe('menu.wd.expandDirs menu.wd.quickSuffix')
    expect(after.find(action => action.id === 'nc-wd.expand-all')?.label).toBe('menu.wd.expandAll')
    const quick = await branch.resolve('nc-wd.quick', directoryValue)
    expect(quick).toHaveLength(1)
    expect(quick[0]?.label).toBe('menu.wd.quick')
    quick[0]?.run?.()
    expect(branch.expanded['/srv/games']).toBe(false)
  })
})