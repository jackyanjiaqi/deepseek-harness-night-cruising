/**
 * Night Cruising unified workspace tree — DATA LAYER.
 *
 * Produces the "maximally detailed tree" (最大化细节树): real nodes (Workspaces
 * and registered working directories) plus the virtual filesystem nodes beneath
 * every directory-attribute node. Pure and complete; the rendering layer adds
 * lazy filesystem loading, filtering presets, and display (design doc 07 §2-3).
 *
 * One node merges workspace and directory characteristics on a single path:
 * - `isWorkspace`: a Workspace lives at this path.
 * - `isDirectory`: the path is explicitly registered as a working directory.
 * - `rendersFS`: the EFFECTIVE directory attribute — explicit `isDirectory` OR
 *   inherited from a `rendersFS` ancestor. An inner Workspace under an outer
 *   working directory overlaps the virtual directory nodes of the level-by-level
 *   rendering, so it inherits `rendersFS` and expands its own filesystem even
 *   though it is not itself a registered working directory.
 *
 * Inclusion and attachment rules (design doc 07 §3):
 * - A node enters the tree iff `isReal` (workspace ∪ working directory) OR
 *   `rendersFS`.
 * - Each included node attaches to its nearest INCLUDED ancestor. Virtual
 *   intermediate levels under a workspace-only node are therefore not included,
 *   and a real directory below one attaches directly to it — the same collapse
 *   stock DSH uses for "workspace contains workspace".
 * - `rendersFS` nodes expose their filesystem children (from `entriesByPath`,
 *   loaded lazily by the rendering layer); a Workspace's Sessions sit at the
 *   same level as its first-level subdirectories and files.
 */
import type { WorkspaceId, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  findWorkingDirectory, normalizedDirectoryPath, workingDirectoryPaths,
  type WorkingDirectoryRegistry,
} from './working-directories.ts'

/** One filesystem entry as reported by the `dsh-nc-workspace-fs` bridge. */
export interface UnifiedFileEntry {
  readonly name: string
  /** Absolute path in Host spelling. */
  readonly path: string
  readonly type: 'file' | 'directory' | 'other'
}

/**
 * What a node IS, for rendering dispatch and menus. A path can be a Workspace,
 * a working directory, both, a pure path level, or a file.
 */
export type UnifiedNodeKind =
  | 'workspace'            // Workspace only (stock group row)
  | 'working-directory'    // registered working directory only
  | 'both'                 // Workspace AND working directory
  | 'virtual-directory'    // pure path level (ancestor or filesystem directory)
  | 'file'                 // file leaf

/** One level of a collapsed single-line chain (design doc 07 §3 rule 5). */
export interface UnifiedChainLevel {
  /** Normalized absolute path of this level. */
  readonly path: string
  /** Basename shown in the chain label. */
  readonly name: string
}

/** One derived tree node. Pure data; product copy stays in the locale dictionaries. */
export interface UnifiedTreeNode {
  /** Normalized absolute path (Host spelling, no trailing separator). */
  readonly path: string
  /** Basename; the chain label for a collapsed single-line node (rendering concern). */
  readonly name: string
  /**
   * The path this row's actions target: the chain's selected level, or the
   * chain's last level when nothing else is selected.
   */
  readonly targetPath: string
  readonly kind: UnifiedNodeKind
  readonly isWorkspace: boolean
  readonly workspaceId: WorkspaceId | undefined
  /** Explicitly registered as a working directory (NOT "has children"). */
  readonly isDirectory: boolean
  /** Effective directory attribute: explicit OR inherited. Decides filesystem expansion. */
  readonly rendersFS: boolean
  readonly isFile: boolean
  /** Real node: a Workspace or a registered working directory. */
  readonly isReal: boolean
  /** Visible Sessions accounted to this Workspace (rendering attaches the rows). */
  readonly sessionCount: number
  readonly expanded: boolean
  /** The selected Session lives at or below this node. */
  readonly containsCurrent: boolean
  /** Distance from the tree root; indentation only. */
  readonly depth: number
  /**
   * The single-line chain this row stands for. One entry for an ordinary node;
   * several when a branchless directory chain collapsed into this row, in which
   * case `path` is the chain's LAST level (the default action target) and the
   * intermediate levels are rendered as one label.
   */
  readonly chain: readonly UnifiedChainLevel[]
  readonly children: readonly UnifiedTreeNode[]
}

/**
 * Which filesystem entries survive the current filter (design doc 07 §3 rule 4).
 * The data layer stays complete; the filter decides what the rendered tree shows.
 */
export interface UnifiedTreeFilter {
  /** Hide dotfiles and dot-directories. */
  readonly hideHidden: boolean
  /** Hide directories with no children at all (not merely none loaded yet). */
  readonly hideEmptyDirectories: boolean
}

/** Everything the derivation needs. Filesystem entries arrive lazily from the rendering layer. */
export interface UnifiedTreeInput {
  readonly workspaces: readonly WorkspaceView[]
  readonly registry: WorkingDirectoryRegistry
  /**
   * The chain level each collapsed row acts on, keyed by the row's normalized
   * path. Absent means the chain's last level (the default action target).
   */
  readonly chainTargets: Readonly<Record<string, string>>
  /**
   * Children for expanded `rendersFS` nodes, keyed by normalized parent path.
   * The rendering layer fills this from `/nc-ws-fs/api/list` as nodes expand;
   * an absent key means "not loaded yet" (the node stays collapsed).
   */
  readonly entriesByPath: ReadonlyMap<string, readonly UnifiedFileEntry[]>
  /** What the rendered tree hides; omitted means show everything. */
  readonly filter?: UnifiedTreeFilter
  readonly sessionCountByWorkspace: ReadonlyMap<WorkspaceId, number>
  readonly currentSessionId: SessionId | undefined
  readonly currentWorkspaceId: WorkspaceId | undefined
}

const baseName = (path: string): string => path.split(/[/\\]/).filter(Boolean).at(-1) ?? path

/** Direct path parent of a normalized path, or undefined at a root. */
function parentPath(path: string): string | undefined {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  if (cut <= 0) return undefined
  const head = path.slice(0, cut)
  return /^[A-Za-z]:$/.test(head) ? undefined : (head === '' ? undefined : head)
}

/** Split a normalized path into its ancestor directory prefixes, shortest first. */
function ancestorPrefixes(path: string): string[] {
  const prefixes: string[] = []
  let cursor = normalizedDirectoryPath(path)
  for (;;) {
    const parent = parentPath(cursor)
    if (parent === undefined) break
    prefixes.push(parent)
    cursor = parent
  }
  return prefixes.reverse()
}

interface RawNode {
  readonly path: string
  isWorkspace: boolean
  workspaceId: WorkspaceId | undefined
  isDirectory: boolean
  isFile: boolean
  sessionCount: number
  /** Direct path parent within the raw map (set during linking). */
  parent: string | undefined
}

function ensure(raw: Map<string, RawNode>, path: string): RawNode {
  const normalized = normalizedDirectoryPath(path)
  if (normalized === '') throw new Error('unified tree: empty path')
  const existing = raw.get(normalized)
  if (existing !== undefined) return existing
  const created: RawNode = {
    path: normalized, isWorkspace: false, workspaceId: undefined,
    isDirectory: false, isFile: false, sessionCount: 0, parent: undefined,
  }
  raw.set(normalized, created)
  return created
}

/**
 * Derive the unified tree.
 * @param input - workspaces, registry, lazily loaded filesystem entries, selection.
 * @returns included root nodes in path order, each with its attached subtree.
 */
export function deriveUnifiedTree(input: UnifiedTreeInput): UnifiedTreeNode[] {
  const raw = new Map<string, RawNode>()

  // 1. Real nodes: Workspaces and registered working directories.
  for (const workspace of input.workspaces) {
    const node = ensure(raw, workspace.path)
    node.isWorkspace = true
    node.workspaceId = workspace.workspaceId
    node.sessionCount = input.sessionCountByWorkspace.get(workspace.workspaceId) ?? 0
  }
  for (const path of workingDirectoryPaths(input.registry)) {
    ensure(raw, path).isDirectory = true
  }

  // 2. Filesystem entries the rendering layer has loaded for expanded nodes.
  //    The parent level is ensured so entries attach even when it is a pure path
  //    level; rendersFS inheritance flows from ancestors, nothing real is marked.
  const filter = input.filter ?? { hideHidden: false, hideEmptyDirectories: false }
  const hidden = (path: string): boolean => filter.hideHidden && baseName(path).startsWith('.')
  // A directory counts as empty only once its own listing has loaded and holds
  // nothing; an unloaded directory is not empty, it is unknown.
  const emptyDirectory = (path: string): boolean => {
    const loaded = input.entriesByPath.get(path)
    return filter.hideEmptyDirectories && loaded !== undefined && loaded.length === 0
  }
  for (const [parentPathKey, entries] of input.entriesByPath) {
    // An empty directory's own listing must not resurrect it: the filter hides
    // the directory, so its parent level is only ensured when it survives.
    if (!hidden(parentPathKey) && !emptyDirectory(parentPathKey)) ensure(raw, parentPathKey)
    for (const entry of entries) {
      if (hidden(entry.path)) continue
      if (entry.type === 'directory' && emptyDirectory(entry.path)) continue
      const node = ensure(raw, entry.path)
      node.isFile = entry.type === 'file'
    }
  }

  // 3. Ancestors: every included path needs its directory chain to connect it.
  for (const path of [...raw.keys()]) {
    for (const ancestor of ancestorPrefixes(path)) ensure(raw, ancestor)
  }

  // 4. Link direct path parents (nearest existing raw ancestor by path prefix).
  const sorted = [...raw.values()].sort((a, b) => (a.path < b.path ? -1 : 1))
  for (const node of sorted) node.parent = nearestRawAncestor(node.path, raw)

  // 5. rendersFS: explicit working directory OR inherited from the path parent.
  //    Files are leaves and never expand a filesystem, so they are never rendersFS.
  const rendersFS = new Map<string, boolean>()
  for (const node of sorted) {
    const inherited = node.parent !== undefined && rendersFS.get(node.parent) === true
    rendersFS.set(node.path, !node.isFile && (node.isDirectory || inherited))
  }

  // 6. Inclusion: real OR rendersFS OR a file (filesystem content is always shown
  //    beneath its loaded parent). Attachment: nearest included ancestor.
  const included = (node: RawNode): boolean =>
    node.isWorkspace || node.isDirectory || node.isFile || rendersFS.get(node.path) === true
  const includedAncestor = (path: string): string | undefined => {
    let cursor = parentPath(path)
    while (cursor !== undefined) {
      const node = raw.get(cursor)
      if (node !== undefined && included(node)) return cursor
      cursor = parentPath(cursor)
    }
    return undefined
  }

  const childrenOf = new Map<string, RawNode[]>()
  const roots: RawNode[] = []
  for (const node of sorted) {
    if (!included(node)) continue
    const parent = includedAncestor(node.path)
    if (parent === undefined) roots.push(node)
    else {
      const list = childrenOf.get(parent)
      if (list === undefined) childrenOf.set(parent, [node])
      else list.push(node)
    }
  }

  // 7. Build output nodes bottom-up (depth, containsCurrent, children).
  const containsCurrent = (node: RawNode): boolean => {
    if (input.currentWorkspaceId === undefined) return false
    if (node.workspaceId === input.currentWorkspaceId) return true
    const prefix = node.path + '/'
    return input.workspaces.some(workspace => workspace.workspaceId === input.currentWorkspaceId
      && normalizedDirectoryPath(workspace.path).startsWith(prefix))
  }
  /**
   * A branchless directory chain below `node` collapses into one row: every
   * level that is a plain virtual directory holding exactly one child, and that
   * child is itself a directory, folds in. A real node (Workspace or registered
   * working directory) or a branch ends the chain, so it keeps its own row.
   */
  const chainTail = (node: RawNode): RawNode[] => {
    const levels: RawNode[] = []
    let cursor = node
    for (;;) {
      // A directory whose own listing has not loaded is unknown, not
      // branchless: folding it into a chain would absorb a parent row and
      // hide its real children. Only collapse levels we have listed.
      if (!input.entriesByPath.has(cursor.path)) break
      const kids = childrenOf.get(cursor.path) ?? []
      if (kids.length !== 1) break
      const only = kids[0]!
      if (only.isFile || only.isWorkspace || only.isDirectory) break
      if (rendersFS.get(only.path) !== true) break
      levels.push(only)
      cursor = only
    }
    return levels
  }
  const build = (node: RawNode, depth: number): UnifiedTreeNode => {
    const tail = chainTail(node)
    // The chain's LAST level is the row: it owns the path, kind, expansion, and
    // children. Every earlier level only contributes its name to the label.
    const head = tail.at(-1) ?? node
    // Sibling order: Sessions first, then directories, then files, each group
    // in path order (design doc 07 §3 rule 1). Sessions are not tree nodes, so
    // this only orders the filesystem rows that follow them.
    const kids = (childrenOf.get(head.path) ?? [])
      .map(child => build(child, depth + 1))
      .sort((a, b) => {
        const rank = (node: UnifiedTreeNode): number => node.isFile ? 2 : node.isWorkspace ? 0 : 1
        const byRank = rank(a) - rank(b)
        return byRank !== 0 ? byRank : (a.path < b.path ? -1 : 1)
      })
    // The chain's selected level is the row's action target; the default is the
    // last level. The row still renders the whole chain as one label.
    const selected = input.chainTargets[head.path]
    const target = selected !== undefined && tail.some(level => level.path === selected) ? selected : head.path
    return {
      path: head.path,
      name: baseName(head.path),
      targetPath: target,
      kind: kindOf(head),
      isWorkspace: head.isWorkspace,
      workspaceId: head.workspaceId,
      isDirectory: head.isDirectory,
      rendersFS: rendersFS.get(head.path) === true,
      isFile: head.isFile,
      isReal: head.isWorkspace || head.isDirectory,
      sessionCount: head.sessionCount,
      expanded: input.registry.expansion[head.path] === true,
      containsCurrent: containsCurrent(head),
      depth,
      chain: [
        { path: node.path, name: baseName(node.path) },
        ...tail.map(level => ({ path: level.path, name: baseName(level.path) })),
      ],
      children: kids,
    }
  }
  // A node absorbed by a chain is rendered by that chain's head, never as its
  // own root: emitting both would duplicate the subtree.
  const absorbed = new Set<string>()
  for (const node of roots) for (const level of chainTail(node)) absorbed.add(level.path)
  return roots.filter(node => !absorbed.has(node.path)).map(node => build(node, 0)).sort((a, b) => (a.path < b.path ? -1 : 1))
}

function kindOf(node: RawNode): UnifiedNodeKind {
  if (node.isFile) return 'file'
  if (node.isWorkspace && node.isDirectory) return 'both'
  if (node.isWorkspace) return 'workspace'
  if (node.isDirectory) return 'working-directory'
  return 'virtual-directory'
}

/** Nearest existing raw ancestor of a path by directory prefix, or undefined. */
function nearestRawAncestor(path: string, raw: ReadonlyMap<string, RawNode>): string | undefined {
  let cursor = parentPath(path)
  while (cursor !== undefined) {
    if (raw.has(cursor)) return cursor
    cursor = parentPath(cursor)
  }
  return undefined
}

/**
 * The nearest registered working directory at or above a path, stopping at the
 * first one so a child working directory blocks higher ones (design doc 07 §2.4).
 */
export function nearestWorkingDirectoryRoot(path: string, roots: readonly string[]): string | undefined {
  const wanted = normalizedDirectoryPath(path)
  let best: string | undefined
  for (const root of roots) {
    const normalized = normalizedDirectoryPath(root)
    if (normalized === '' || wanted === normalized) continue
    if (wanted.startsWith(normalized + '/') && (best === undefined || normalized.length > best.length)) best = normalized
  }
  return best
}

/**
 * The root a relative address is measured from. Piercing walks to the topmost
 * working directory; otherwise the nearest one wins (design doc 07 §2.4).
 */
export function relativeAddressRoot(path: string, registry: WorkingDirectoryRegistry): string | undefined {
  const roots = workingDirectoryPaths(registry)
  const nearest = nearestWorkingDirectoryRoot(path, roots)
  if (nearest === undefined) return undefined
  const record = findWorkingDirectory(registry, nearest)
  if (record?.pierceRelative !== true) return nearest
  return roots.reduce((top, current) => (current.length < top.length ? current : top), nearest)
}
