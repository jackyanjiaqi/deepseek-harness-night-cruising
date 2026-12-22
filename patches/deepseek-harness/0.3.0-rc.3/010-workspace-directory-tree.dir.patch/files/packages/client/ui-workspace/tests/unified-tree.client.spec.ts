/**
 * Unit tests for the unified workspace tree DATA LAYER (design doc 07 §2-3).
 * Pure derivation: workspaces + registry + lazily loaded filesystem entries.
 */
import { describe, expect, it } from 'vitest'
import {
  deriveUnifiedTree, nearestWorkingDirectoryRoot, relativeAddressRoot,
  type UnifiedFileEntry, type UnifiedTreeInput,
} from '../src/client/unified-tree.ts'
import type { WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { WorkingDirectoryRegistry } from '../src/client/working-directories.ts'

const workspace = (workspaceId: string, path: string): WorkspaceView => ({
  workspaceId: workspaceId as WorkspaceView['workspaceId'], path, title: path,
  sessionIds: [], createdAt: 0, updatedAt: 0,
} as WorkspaceView)

const registry = (directories: readonly string[], expansion: Record<string, boolean> = {}): WorkingDirectoryRegistry => ({
  version: 1,
  directories: directories.map((path, index) => ({
    id: `wd-${index}`, path, title: '', createdAt: '2026-12-07T00:00:00.000Z', pierceRelative: false,
  })),
  expansion,
})

const entry = (path: string, type: UnifiedFileEntry['type'] = 'directory'): UnifiedFileEntry => ({
  name: path.split('/').pop() ?? path, path, type,
})

function input(partial: Partial<UnifiedTreeInput> & { workspaces: readonly WorkspaceView[] }): UnifiedTreeInput {
  return {
    registry: registry([]),
    chainTargets: {},
    entriesByPath: new Map(),
    sessionCountByWorkspace: new Map(),
    currentSessionId: undefined,
    currentWorkspaceId: undefined,
    ...partial,
  }
}

const paths = (nodes: readonly { path: string; children?: readonly unknown[] }[]): string[] =>
  nodes.flatMap(node => [node.path, ...paths((node.children ?? []) as { path: string }[])])

describe('deriveUnifiedTree — stock fallback', () => {
  it('renders plain workspace groups when no working directory is registered', () => {
    const tree = deriveUnifiedTree(input({
      workspaces: [workspace('w1', '/home/x/proj')],
      sessionCountByWorkspace: new Map([['w1' as never, 3]]),
    }))
    expect(tree).toHaveLength(1)
    expect(tree[0]!.kind).toBe('workspace')
    expect(tree[0]!.isWorkspace).toBe(true)
    expect(tree[0]!.rendersFS).toBe(false)
    expect(tree[0]!.sessionCount).toBe(3)
    expect(tree[0]!.children).toHaveLength(0)
  })

  it('does not invent filesystem levels for a workspace-only node', () => {
    const tree = deriveUnifiedTree(input({ workspaces: [workspace('w1', '/home/x/proj')] }))
    expect(paths(tree)).toEqual(['/home/x/proj'])
  })
})

describe('deriveUnifiedTree — working directory expansion', () => {
  it('expands a registered working directory level by level from loaded entries', () => {
    const tree = deriveUnifiedTree(input({
      workspaces: [],
      registry: registry(['/srv']),
      entriesByPath: new Map([
        ['/srv', [entry('/srv/a'), entry('/srv/readme.md', 'file')]],
        ['/srv/a', [entry('/srv/a/b')]],
        ['/srv/a/b', [entry('/srv/a/b/deep.txt', 'file')]],
      ]),
    }))
    expect(tree).toHaveLength(1)
    expect(tree[0]!.kind).toBe('working-directory')
    expect(tree[0]!.rendersFS).toBe(true)
    // `/srv/a` and `/srv/a/b` are a branchless chain, so they collapse into one
    // row whose path is the chain's last level (design doc 07 §3 rule 5).
    expect(paths(tree)).toEqual(['/srv', '/srv/a/b', '/srv/a/b/deep.txt', '/srv/readme.md'])
    const collapsed = tree[0]!.children.find(child => child.path === '/srv/a/b')!
    expect(collapsed.chain.map(level => level.name)).toEqual(['a', 'b'])
  })

  it('marks file leaves and keeps directories collapsible', () => {
    const tree = deriveUnifiedTree(input({
      workspaces: [],
      registry: registry(['/srv']),
      entriesByPath: new Map([['/srv', [entry('/srv/x.txt', 'file'), entry('/srv/dir')]]]),
    }))
    const file = tree[0]!.children.find(child => child.path === '/srv/x.txt')
    const dir = tree[0]!.children.find(child => child.path === '/srv/dir')
    expect(file!.isFile).toBe(true)
    expect(file!.kind).toBe('file')
    expect(file!.rendersFS).toBe(false)
    expect(dir!.kind).toBe('virtual-directory')
    expect(dir!.rendersFS).toBe(true)
  })
})

describe('deriveUnifiedTree — rendersFS inheritance (overlapping inner workspace)', () => {
  it('an inner workspace under a working directory inherits rendersFS and expands its own files', () => {
    const tree = deriveUnifiedTree(input({
      workspaces: [workspace('wInner', '/srv/games')],
      registry: registry(['/srv']),
      entriesByPath: new Map([
        ['/srv', [entry('/srv/games')]],
        ['/srv/games', [entry('/srv/games/level1.txt', 'file')]],
      ]),
    }))
    const srv = tree[0]!
    expect(srv.path).toBe('/srv')
    expect(srv.rendersFS).toBe(true)
    const inner = srv.children.find(child => child.path === '/srv/games')!
    expect(inner.isWorkspace).toBe(true)
    expect(inner.isDirectory).toBe(false)
    expect(inner.rendersFS).toBe(true) // inherited, not explicit
    expect(inner.kind).toBe('workspace')
    expect(paths(inner.children)).toEqual(['/srv/games/level1.txt'])
  })
})

describe('deriveUnifiedTree — single-line chain collapse', () => {
  it('collapses a branchless directory chain into one row ending at its last level', () => {
    const tree = deriveUnifiedTree(input({
      workspaces: [],
      registry: registry(['/srv']),
      entriesByPath: new Map([
        ['/srv', [entry('/srv/a')]],
        ['/srv/a', [entry('/srv/a/b')]],
        ['/srv/a/b', [entry('/srv/a/b/c')]],
        ['/srv/a/b/c', [entry('/srv/a/b/c/deep.txt', 'file')]],
      ]),
    }))
    // /srv → /srv/a → /srv/a/b → /srv/a/b/c is one line; the file below it stays its own row.
    expect(paths(tree)).toEqual(['/srv/a/b/c', '/srv/a/b/c/deep.txt'])
    expect(tree[0]!.path).toBe('/srv/a/b/c')
    expect(tree[0]!.chain.map(level => level.name)).toEqual(['srv', 'a', 'b', 'c'])
  })

  it('stops the chain at a branch, a file, or a real node', () => {
    const tree = deriveUnifiedTree(input({
      workspaces: [workspace('wInner', '/srv/a/b')],
      registry: registry(['/srv']),
      entriesByPath: new Map([
        ['/srv', [entry('/srv/a'), entry('/srv/sibling')]],
        ['/srv/a', [entry('/srv/a/b')]],
        ['/srv/a/b', [entry('/srv/a/b/deep.txt', 'file')]],
      ]),
    }))
    // /srv branches (a + sibling), so it keeps its own row; the Workspace at
    // /srv/a/b ends the chain and renders as a Workspace row under /srv/a.
    expect(tree[0]!.path).toBe('/srv')
    expect(tree[0]!.chain.map(level => level.name)).toEqual(['srv'])
    const a = tree[0]!.children.find(child => child.path === '/srv/a')!
    expect(a.chain.map(level => level.name)).toEqual(['a'])
    const inner = a.children.find(child => child.path === '/srv/a/b')!
    expect(inner.isWorkspace).toBe(true)
    expect(inner.chain.map(level => level.name)).toEqual(['b'])
  })

  it('does not collapse a directory whose own listing has not loaded', () => {
    const tree = deriveUnifiedTree(input({
      workspaces: [],
      registry: registry(['/plugins']),
      entriesByPath: new Map([
        ['/plugins', [entry('/plugins/account-mesh'), entry('/plugins/doc-server')]],
        ['/plugins/account-mesh/.tmp/apply', [
          entry('/plugins/account-mesh/.tmp/apply/home'),
          entry('/plugins/account-mesh/.tmp/apply/night-home'),
        ]],
      ]),
    }))
    // account-mesh and .tmp have no loaded listing, so they keep their own
    // rows instead of being folded into `account-mesh/.tmp/apply`.
    const plugins = tree[0]!
    expect(plugins.path).toBe('/plugins')
    const account = plugins.children.find(child => child.path === '/plugins/account-mesh')!
    expect(account.chain.map(level => level.name)).toEqual(['account-mesh'])
    const tmp = account.children.find(child => child.path === '/plugins/account-mesh/.tmp')!
    expect(tmp.chain.map(level => level.name)).toEqual(['.tmp'])
    expect(tmp.children[0]!.path).toBe('/plugins/account-mesh/.tmp/apply')
    expect(tmp.children[0]!.chain.map(level => level.name)).toEqual(['apply'])
  })

  it('keeps a loaded branchless child chain collapsed under an unloaded parent', () => {
    const tree = deriveUnifiedTree(input({
      workspaces: [],
      registry: registry(['/plugins']),
      entriesByPath: new Map([
        ['/plugins', [entry('/plugins/account-mesh'), entry('/plugins/doc-server')]],
        ['/plugins/account-mesh/.tmp', [entry('/plugins/account-mesh/.tmp/apply')]],
        ['/plugins/account-mesh/.tmp/apply', [
          entry('/plugins/account-mesh/.tmp/apply/home'),
          entry('/plugins/account-mesh/.tmp/apply/night-home'),
        ]],
      ]),
    }))
    const plugins = tree[0]!
    const account = plugins.children.find(child => child.path === '/plugins/account-mesh')!
    expect(account.chain.map(level => level.name)).toEqual(['account-mesh'])
    const chain = account.children.find(child => child.path === '/plugins/account-mesh/.tmp/apply')!
    expect(chain.chain.map(level => level.name)).toEqual(['.tmp', 'apply'])
    expect(chain.children.map(child => child.path)).toEqual([
      '/plugins/account-mesh/.tmp/apply/home',
      '/plugins/account-mesh/.tmp/apply/night-home',
    ])
  })
})

describe('deriveUnifiedTree — filesystem filter', () => {
  it('hides dotfiles and dot-directories when requested', () => {
    const entries = new Map([
      ['/srv', [entry('/srv/.git'), entry('/srv/.env', 'file'), entry('/srv/src')]],
      ['/srv/src', [entry('/srv/src/main.ts', 'file')]],
    ])
    const shown = deriveUnifiedTree(input({ workspaces: [], registry: registry(['/srv']), entriesByPath: entries }))
    // /srv branches (`.env`, `.git`, `src`), so it keeps its own row.
    expect(paths(shown)).toEqual(['/srv', '/srv/.git', '/srv/src', '/srv/src/main.ts', '/srv/.env'])
    const filtered = deriveUnifiedTree(input({
      workspaces: [], registry: registry(['/srv']), entriesByPath: entries,
      filter: { hideHidden: true, hideEmptyDirectories: false },
    }))
    // Only `src` survives, so the branchless chain folds it into the row.
    expect(paths(filtered)).toEqual(['/srv/src', '/srv/src/main.ts'])
    expect(filtered[0]!.chain.map(level => level.name)).toEqual(['srv', 'src'])
  })

  it('hides a directory only once its listing has loaded and holds nothing', () => {
    const entries = new Map([
      ['/srv', [entry('/srv/empty'), entry('/srv/unloaded'), entry('/srv/full')]],
      ['/srv/empty', []],
      ['/srv/full', [entry('/srv/full/x.txt', 'file')]],
    ])
    const filtered = deriveUnifiedTree(input({
      workspaces: [], registry: registry(['/srv']), entriesByPath: entries,
      filter: { hideHidden: false, hideEmptyDirectories: true },
    }))
    // `unloaded` has no listing yet, so it is unknown rather than empty.
    expect(paths(filtered)).toEqual(['/srv', '/srv/full', '/srv/full/x.txt', '/srv/unloaded'])
  })
})

describe('deriveUnifiedTree — chain level selection', () => {
  it('reports the selected level as the row action target and keeps the chain label intact', () => {
    const entries = new Map([
      ['/srv', [entry('/srv/a')]],
      ['/srv/a', [entry('/srv/a/b')]],
      ['/srv/a/b', [entry('/srv/a/b/deep.txt', 'file')]],
    ])
    const defaultTarget = deriveUnifiedTree(input({ workspaces: [], registry: registry(['/srv']), entriesByPath: entries }))
    expect(defaultTarget[0]!.path).toBe('/srv/a/b')
    expect(defaultTarget[0]!.targetPath).toBe('/srv/a/b')

    const retargeted = deriveUnifiedTree(input({
      workspaces: [], registry: registry(['/srv']), entriesByPath: entries,
      chainTargets: { '/srv/a/b': '/srv/a' },
    }))
    expect(retargeted[0]!.path).toBe('/srv/a/b')
    expect(retargeted[0]!.targetPath).toBe('/srv/a')
    expect(retargeted[0]!.chain.map(level => level.name)).toEqual(['srv', 'a', 'b'])

    // A level that is not part of this chain is ignored, so the default stands.
    const stale = deriveUnifiedTree(input({
      workspaces: [], registry: registry(['/srv']), entriesByPath: entries,
      chainTargets: { '/srv/a/b': '/elsewhere' },
    }))
    expect(stale[0]!.targetPath).toBe('/srv/a/b')
  })
})

describe('deriveUnifiedTree — workspace-only collapse', () => {
  it('attaches a real working directory directly under a workspace-only node, skipping virtual levels', () => {
    const tree = deriveUnifiedTree(input({
      workspaces: [workspace('wTop', '/projects')],
      registry: registry(['/projects/a/b/games']),
      entriesByPath: new Map(),
    }))
    const top = tree[0]!
    expect(top.path).toBe('/projects')
    expect(top.kind).toBe('workspace')
    expect(top.rendersFS).toBe(false)
    // The virtual levels /projects/a and /projects/a/b are NOT rendered; the
    // real working directory attaches straight to the workspace node.
    expect(top.children).toHaveLength(1)
    expect(top.children[0]!.path).toBe('/projects/a/b/games')
    expect(top.children[0]!.kind).toBe('working-directory')
    expect(top.children[0]!.rendersFS).toBe(true)
  })
})

describe('deriveUnifiedTree — workspace that is also a working directory', () => {
  it('puts Sessions and first-level subdirectories/files at the same level', () => {
    const tree = deriveUnifiedTree(input({
      workspaces: [workspace('wBoth', '/srv')],
      registry: registry(['/srv']),
      sessionCountByWorkspace: new Map([['wBoth' as never, 2]]),
      entriesByPath: new Map([['/srv', [entry('/srv/sub'), entry('/srv/file.txt', 'file')]]]),
    }))
    const node = tree[0]!
    expect(node.kind).toBe('both')
    expect(node.isWorkspace).toBe(true)
    expect(node.isDirectory).toBe(true)
    expect(node.rendersFS).toBe(true)
    expect(node.sessionCount).toBe(2)
    // Directories lead files at the same level (design doc 07 §3 rule 1).
    expect(paths(node.children)).toEqual(['/srv/sub', '/srv/file.txt'])
  })
})

describe('deriveUnifiedTree — sibling order and multi-root layout', () => {
  it('orders siblings as directories then files, each in path order', () => {
    const tree = deriveUnifiedTree(input({
      workspaces: [],
      registry: registry(['/srv']),
      entriesByPath: new Map([
        ['/srv', [entry('/srv/z.txt', 'file'), entry('/srv/b'), entry('/srv/a.txt', 'file'), entry('/srv/a')]],
        ['/srv/a', [entry('/srv/a/x.txt', 'file')]],
        ['/srv/b', [entry('/srv/b/y.txt', 'file')]],
      ]),
    }))
    expect(tree[0]!.children.map(child => child.path)).toEqual(['/srv/a', '/srv/b', '/srv/a.txt', '/srv/z.txt'])
  })

  it('keeps several registered roots as separate top-level rows in path order', () => {
    const tree = deriveUnifiedTree(input({
      workspaces: [],
      registry: registry(['/beta', '/alpha']),
      entriesByPath: new Map([['/beta', [entry('/beta/b.txt', 'file')]], ['/alpha', [entry('/alpha/a.txt', 'file')]]]),
    }))
    expect(tree.map(node => node.path)).toEqual(['/alpha', '/beta'])
    expect(tree.every(node => node.kind === 'working-directory')).toBe(true)
  })

  it('marks containsCurrent only on the path that holds the selected Workspace', () => {
    const tree = deriveUnifiedTree(input({
      workspaces: [workspace('wInner', '/srv/games')],
      registry: registry(['/srv']),
      entriesByPath: new Map([['/srv', [entry('/srv/games'), entry('/srv/other')]]]),
      currentWorkspaceId: 'wInner' as never,
    }))
    expect(tree[0]!.containsCurrent).toBe(true)
    const inner = tree[0]!.children.find(child => child.path === '/srv/games')!
    expect(inner.containsCurrent).toBe(true)
    const other = tree[0]!.children.find(child => child.path === '/srv/other')!
    expect(other.containsCurrent).toBe(false)
  })
})

describe('nearestWorkingDirectoryRoot / relativeAddressRoot', () => {
  it('stops at the nearest registered working directory (child blocks higher)', () => {
    const roots = ['/srv', '/srv/games']
    expect(nearestWorkingDirectoryRoot('/srv/games/store/game.txt', roots)).toBe('/srv/games')
    expect(nearestWorkingDirectoryRoot('/srv/other/x.txt', roots)).toBe('/srv')
    expect(nearestWorkingDirectoryRoot('/elsewhere/x.txt', roots)).toBeUndefined()
  })

  it('pierces to the topmost working directory when enabled', () => {
    const reg: WorkingDirectoryRegistry = {
      version: 1,
      directories: [
        { id: 'a', path: '/srv', title: '', createdAt: '', pierceRelative: false },
        { id: 'b', path: '/srv/games', title: '', createdAt: '', pierceRelative: true },
      ],
      expansion: {},
    }
    // The path's nearest working directory is /srv/games; its pierceRelative
    // routes relative addresses to the topmost working directory (/srv).
    expect(relativeAddressRoot('/srv/games/store/x.txt', reg)).toBe('/srv')
  })
})