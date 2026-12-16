/**
 * Night Cruising directory tree: organizes Workspaces and registered working
 * directories into one path-hierarchy view for the sidebar.
 *
 * The tree is derived, never stored: only the registry and the expansion map
 * persist. A node is a directory path; Sessions reach it through the Workspace
 * that accounts for them.
 */
import type { WorkspaceId, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { owningParentFolder } from './tree.ts'
import {
  findWorkingDirectory, normalizedDirectoryPath, topmostWorkingDirectory,
  workingDirectoryPaths, type WorkingDirectoryRegistry,
} from './working-directories.ts'

/** How a directory row earns its menu and rendering rules. */
export type DirectoryNodeKind =
  /** A directory the user registered as a working directory. */
  | 'real'
  /** A Workspace, or a directory below a working directory, treated like one. */
  | 'virtual'
  /** A pure path node: an ancestor of a real or virtual node. */
  | 'child-only'

/** One level of a collapsed single-line chain. */
export interface DirectoryChainLevel {
  readonly path: string
  readonly name: string
}

/** One derived directory row. Pure data; product copy stays in the locale dictionaries. */
export interface DirectoryNode {
  readonly kind: DirectoryNodeKind
  /** Normalized absolute path; the chain's last level for a collapsed node. */
  readonly path: string
  /** Basename, or the `/`-joined chain for a collapsed node. */
  readonly label: string
  /** Every collapsed level; the last entry is the default action target. */
  readonly chain: readonly DirectoryChainLevel[]
  /** The Workspace at this path, when one exists. */
  readonly workspaceId: WorkspaceId | undefined
  /** Sessions accounted to this node or any descendant, archives included. */
  readonly sessionCount: number
  readonly expanded: boolean
  /** Whether the selected Session lives at or below this node. */
  readonly containsCurrent: boolean
  /** Distance from the tree root, used for indentation only. */
  readonly depth: number
  readonly children: readonly DirectoryNode[]
}

/** Everything the derivation needs from the live sidebar state. */
export interface DirectoryTreeInput {
  readonly workspaces: readonly WorkspaceView[]
  readonly registry: WorkingDirectoryRegistry
  /** Session ids by Workspace, used for per-node counts. */
  readonly sessionCountByWorkspace: ReadonlyMap<WorkspaceId, number>
  /** The selected Session, when the sidebar has one. */
  readonly currentSessionId: SessionId | undefined
  /** Workspace id owning {@link DirectoryTreeInput.currentSessionId}. */
  readonly currentWorkspaceId: WorkspaceId | undefined
}

/**
 * The nearest registered working directory at or above a path, stopping at the
 * first one found so a child working directory blocks higher ones.
 * @param path - Host-spelled absolute path.
 * @param roots - registered working-directory paths.
 * @returns the nearest root, or undefined when nothing contains the path.
 */
export function nearestWorkingDirectoryRoot(path: string, roots: readonly string[]): string | undefined {
  return owningParentFolder(path, roots)
}

/**
 * The root a relative address is measured from. Piercing walks to the topmost
 * working directory; otherwise the nearest one wins.
 * @param path - Host-spelled absolute path.
 * @param registry - persisted working-directory registry.
 * @returns the root path, or undefined when the path has no working-directory root.
 */
export function relativeAddressRoot(path: string, registry: WorkingDirectoryRegistry): string | undefined {
  const roots = workingDirectoryPaths(registry)
  const nearest = nearestWorkingDirectoryRoot(path, roots)
  if (nearest === undefined) return undefined
  const record = findWorkingDirectory(registry, nearest)
  if (record?.pierceRelative !== true) return nearest
  return topmostWorkingDirectory(registry) ?? nearest
}

const baseName = (path: string): string => path.split(/[/\\]/).filter(Boolean).at(-1) ?? path

interface RawNode {
  readonly path: string
  readonly name: string
  kind: DirectoryNodeKind
  workspaceId: WorkspaceId | undefined
  sessionCount: number
  readonly children: RawNode[]
}

/** Split a normalized path into its ancestor prefixes, shortest first. */
function ancestorPrefixes(path: string): string[] {
  const prefixes: string[] = []
  let cursor = normalizedDirectoryPath(path)
  for (;;) {
    const cut = Math.max(cursor.lastIndexOf('/'), cursor.lastIndexOf('\\'))
    // Stop at the root: `/`, `\`, or a Windows drive such as `C:`.
    if (cut <= 0 || /^[A-Za-z]:$/.test(cursor.slice(0, cut))) break
    cursor = cursor.slice(0, cut)
    prefixes.push(cursor)
  }
  return prefixes.reverse()
}

/** Insert one path and every missing ancestor into the raw tree. */
function insert(raw: Map<string, RawNode>, path: string, kind: DirectoryNodeKind, workspaceId: WorkspaceId | undefined, sessionCount: number): void {
  const normalized = normalizedDirectoryPath(path)
  if (normalized === '') return
  const ensure = (segment: string): RawNode => {
    const existing = raw.get(segment)
    if (existing !== undefined) return existing
    const created: RawNode = { path: segment, name: baseName(segment), kind: 'child-only', workspaceId: undefined, sessionCount: 0, children: [] }
    raw.set(segment, created)
    const parent = owningParentFolder(segment, [...raw.keys()])
    if (parent !== undefined) raw.get(parent)?.children.push(created)
    return created
  }
  for (const ancestor of ancestorPrefixes(normalized)) ensure(ancestor)
  const node = ensure(normalized)
  // A later, more specific source wins over the provisional ancestor placeholder.
  if (node.kind === 'child-only' || kind === 'real') {
    node.kind = kind
    node.workspaceId = workspaceId
    node.sessionCount = sessionCount
  }
}

/**
 * Derive the directory tree rows for the sidebar.
 * @param input - live Workspaces, registry, counts, and selection.
 * @returns root nodes in path order, each with its collapsed chain resolved.
 */
export function deriveDirectoryTree(input: DirectoryTreeInput): DirectoryNode[] {
  const raw = new Map<string, RawNode>()
  const roots = workingDirectoryPaths(input.registry)
  for (const path of roots) insert(raw, path, 'real', undefined, 0)
  for (const workspace of input.workspaces) {
    const record = findWorkingDirectory(input.registry, workspace.path)
    const kind: DirectoryNodeKind = record !== undefined ? 'real' : 'virtual'
    insert(raw, workspace.path, kind, workspace.workspaceId, input.sessionCountByWorkspace.get(workspace.workspaceId) ?? 0)
  }
  const build = (node: RawNode, depth: number): DirectoryNode => ({
    kind: node.kind,
    path: node.path,
    label: node.name,
    // One level per row today; the field stays so a collapsed single-line chain
    // can list its levels without changing the render contract.
    chain: [{ path: node.path, name: node.name }],
    workspaceId: node.workspaceId,
    sessionCount: subtreeSessions(node),
    expanded: input.registry.expansion[normalizedDirectoryPath(node.path)] === true,
    containsCurrent: input.currentWorkspaceId !== undefined && containsWorkspace(node, input.currentWorkspaceId, input.workspaces),
    depth,
    children: node.children
      .map(child => build(child, depth + 1))
      .sort((left, right) => (left.path < right.path ? -1 : 1)),
  })
  const built = [...raw.values()]
    .filter(node => owningParentFolder(node.path, [...raw.keys()]) === undefined)
    .map(node => build(node, 0))
    .sort((left, right) => (left.path < right.path ? -1 : 1))
  return built
}

/** Total Sessions accounted at or below one raw node. */
function subtreeSessions(node: RawNode): number {
  return node.sessionCount + node.children.reduce((total, child) => total + subtreeSessions(child), 0)
}

/** Whether one Workspace lives at or below a raw node's path. */
function containsWorkspace(node: RawNode, workspaceId: WorkspaceId, workspaces: readonly WorkspaceView[]): boolean {
  if (node.workspaceId === workspaceId) return true
  const prefix = normalizedDirectoryPath(node.path) + '/'
  return workspaces.some(workspace => workspace.workspaceId === workspaceId
    && normalizedDirectoryPath(workspace.path).startsWith(prefix))
}