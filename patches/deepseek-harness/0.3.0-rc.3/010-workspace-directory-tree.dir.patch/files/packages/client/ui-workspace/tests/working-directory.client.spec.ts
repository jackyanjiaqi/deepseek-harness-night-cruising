// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import {
  findWorkingDirectory, normalizedDirectoryPath,
  topmostWorkingDirectory, workingDirectoryPaths,
  type WorkingDirectoryRecord, type WorkingDirectoryRegistry,
} from '../src/client/working-directories.ts'
import { deriveDirectoryTree, nearestWorkingDirectoryRoot, relativeAddressRoot } from '../src/client/directory-tree.ts'
import type { WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

const record = (path: string, pierceRelative = false): WorkingDirectoryRecord => ({
  id: `wd-${path}`, path, title: '', createdAt: '2026-12-07T00:00:00.000Z', pierceRelative,
})
const registry = (...directories: WorkingDirectoryRecord[]): WorkingDirectoryRegistry => ({
  version: 1, directories, expansion: {},
})
const workspace = (id: string, path: string, sessionIds: readonly string[] = []): WorkspaceView => ({
  workspaceId: brandString(id),
  path,
  title: path.split('/').at(-1) ?? path,
  sessionIds: sessionIds.map(sessionId => brandString<SessionId>(sessionId)),
  createdAt: '2026-12-07T00:00:00.000Z',
  updatedAt: '2026-12-07T00:00:00.000Z',
})

describe('working directory paths', () => {
  it('normalizes Windows separators and trailing slashes', () => {
    expect(normalizedDirectoryPath('C:\\Users\\tennisprince\\workspace\\')).toBe('C:/Users/tennisprince/workspace')
    expect(normalizedDirectoryPath('/srv/games/')).toBe('/srv/games')
    // A POSIX path keeps its backslashes: they are ordinary characters there.
    expect(normalizedDirectoryPath('/srv/a\\b')).toBe('/srv/a\\b')
  })

  it('finds a record by normalized path and deduplicates the path list', () => {
    const list = registry(record('/srv/games'), record('/srv/games/'))
    expect(findWorkingDirectory(list, '/srv/games')?.path).toBe('/srv/games')
    expect(workingDirectoryPaths(list)).toEqual(['/srv/games'])
    expect(findWorkingDirectory(list, '/srv/other')).toBeUndefined()
  })

  it('reports the topmost working directory as the shortest path', () => {
    const list = registry(record('/srv/games/levels/round1'), record('/srv/games'))
    expect(topmostWorkingDirectory(list)).toBe('/srv/games')
    expect(topmostWorkingDirectory(registry())).toBeUndefined()
  })

})

describe('relative address roots', () => {
  it('stops at the nearest working directory', () => {
    const list = registry(record('/srv'), record('/srv/games'))
    expect(nearestWorkingDirectoryRoot('/srv/games/levels', ['/srv', '/srv/games'])).toBe('/srv/games')
    expect(nearestWorkingDirectoryRoot('/srv/other', ['/srv', '/srv/games'])).toBe('/srv')
    expect(nearestWorkingDirectoryRoot('/srv/games', ['/srv/games'])).toBeUndefined()
  })

  it('pierces to the topmost root only when the node asks for it', () => {
    const plain = registry(record('/srv'), record('/srv/games'))
    expect(relativeAddressRoot('/srv/games/levels', plain)).toBe('/srv/games')
    const piercing = registry(record('/srv'), record('/srv/games', true))
    expect(relativeAddressRoot('/srv/games/levels', piercing)).toBe('/srv')
  })
})

describe('deriveDirectoryTree', () => {
  const counts = (...entries: readonly (readonly [string, number])[]): Map<string, number> =>
    new Map(entries.map(([id, count]) => [brandString(id), count]))

  it('places a Workspace under its registered working directory', () => {
    const nodes = deriveDirectoryTree({
      workspaces: [workspace('alpha', '/srv/games/levels')],
      registry: registry(record('/srv/games')),
      sessionCountByWorkspace: counts(['alpha', 2]),
      currentWorkspaceId: undefined,
    })
    expect(nodes.map(node => node.path)).toEqual(['/srv'])
    expect(nodes[0]?.children.map(node => node.path)).toEqual(['/srv/games'])
    expect(nodes[0]?.children[0]?.children.map(node => node.path)).toEqual(['/srv/games/levels'])
    expect(nodes[0]?.children[0]?.children[0]?.kind).toBe('virtual')
    expect(nodes[0]?.children[0]?.children[0]?.sessionCount).toBe(2)
  })

  it('marks a registered working directory as real even without a Workspace', () => {
    const nodes = deriveDirectoryTree({
      workspaces: [], registry: registry(record('/srv/games')),
      sessionCountByWorkspace: counts(), currentWorkspaceId: undefined,
    })
    const games = nodes[0]?.children.find(node => node.path === '/srv/games')
    expect(games?.kind).toBe('real')
    expect(games?.workspaceId).toBeUndefined()
  })

  it('keeps every path level as its own row', () => {
    const nodes = deriveDirectoryTree({
      workspaces: [workspace('deep', '/srv/games/levels/round1')],
      registry: registry(record('/srv/games')),
      sessionCountByWorkspace: counts(['deep', 1]),
      currentWorkspaceId: undefined,
    })
    const games = nodes[0]?.children.find(node => node.path === '/srv/games')
    expect(games?.label).toBe('games')
    expect(games?.chain).toEqual([{ path: '/srv/games', name: 'games' }])
    const levels = games?.children.find(node => node.path === '/srv/games/levels')
    expect(levels?.children.map(node => node.path)).toEqual(['/srv/games/levels/round1'])
    expect(levels?.children[0]?.kind).toBe('virtual')
  })

  it('keeps branching levels separate', () => {
    const nodes = deriveDirectoryTree({
      workspaces: [workspace('a', '/srv/games/alpha'), workspace('b', '/srv/games/beta')],
      registry: registry(record('/srv/games')),
      sessionCountByWorkspace: counts(['a', 1], ['b', 1]),
      currentWorkspaceId: undefined,
    })
    const games = nodes[0]?.children.find(node => node.path === '/srv/games')
    expect(games?.label).toBe('games')
    expect(games?.children.map(node => node.path)).toEqual(['/srv/games/alpha', '/srv/games/beta'])
    expect(games?.sessionCount).toBe(2)
  })

  it('reads expansion from the registry and flags the selected branch', () => {
    const list = registry(record('/srv/games'))
    list.expansion = { '/srv/games': true }
    const nodes = deriveDirectoryTree({
      workspaces: [workspace('alpha', '/srv/games/alpha')],
      registry: list,
      sessionCountByWorkspace: counts(['alpha', 1]),
      currentWorkspaceId: brandString('alpha'),
    })
    const games = nodes[0]?.children.find(node => node.path === '/srv/games')
    expect(games?.expanded).toBe(true)
    expect(games?.containsCurrent).toBe(true)
    expect(nodes[0]?.containsCurrent).toBe(true)
  })

  it('returns nothing when neither Workspaces nor working directories exist', () => {
    expect(deriveDirectoryTree({
      workspaces: [], registry: registry(),
      sessionCountByWorkspace: counts(), currentWorkspaceId: undefined,
    })).toEqual([])
  })
})