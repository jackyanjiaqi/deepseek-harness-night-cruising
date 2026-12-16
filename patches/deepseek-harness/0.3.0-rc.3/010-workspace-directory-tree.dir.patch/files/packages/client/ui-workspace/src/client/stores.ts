/**
 * The workspace browser's viewing store: the session-list grouping mode,
 * persisted across reloads. Module level exports the factory only (a
 * module-level handle would pin the store identity across plugin reloads);
 * register() receives the factory and the browser derives its PropsStore
 * share from the return type.
 */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { reconcileManualOrder, type ArchivedFilter, type SessionRowState } from './tree.ts'
import { normalizedDirectoryPath, type WorkingDirectoryRecord } from './working-directories.ts'

/** Browser-local order account for the hierarchy-free flat Session list. */
export const FLAT_SESSION_ORDER_KEY = '__flat_session_order__'

/**
 * Session-list grouping mode: sibling Workspace sections, a Workspace tree,
 * Night Cruising's directory-organized tree, or one flat list.
 */
export type SessionGroupBy = 'workspace' | 'workspace-tree' | 'workspace-directory-tree' | 'flat'
/** Session order: saved manual positions or current recency. */
export type SessionOrderBy = 'manual' | 'updated'

/** Workspace browser viewing state persisted across surface remounts and reloads. */
type WorkspaceViewState = {
  groupBy: SessionGroupBy
  orderBy: SessionOrderBy
  /** Explicit group expansion keyed by Workspace identity, including descendants in tree mode. */
  groupExpansion: Record<string, boolean>
  /** Saved manual order per Workspace group plus the browser-local flat-list account. */
  sessionOrderByAccount: Record<string, string[]>
  /** Archived-row visibility; omitted in pre-filter v5 snapshots and read as 'default'. */
  archivedFilter?: ArchivedFilter
  /**
   * Night Cruising working directories that organize the sidebar by path.
   * Omitted in pre-directory v6 snapshots and read as an empty registry.
   */
  workingDirectories?: WorkingDirectoryRecord[]
  /** Directory-tree expansion keyed by normalized path; omitted means collapsed. */
  directoryExpansion?: Record<string, boolean>
  /**
   * The chain level each collapsed row currently acts on, keyed by the row's
   * normalized path. Absent means the chain's last level (the default).
   */
  chainTargets?: Record<string, string>
  /** Filesystem visibility choices for the directory tree; omitted means show everything. */
  directoryFilter?: { hideHidden?: boolean; hideEmptyDirectories?: boolean }
}

type SessionOrderSource = {
  members: Readonly<Record<string, readonly SessionId[]>>
  summaries: SessionListState['byId']
  rowState: Pick<SessionRowState, 'pinnedSessionIds' | 'archivedSessionIds'>
}

/**
 * Annotation twin of the actions literal below (the export needs a declared
 * return type); drift fails assignability at the defineStore call.
 */
type WorkspaceViewActions = {
  setGroupBy: (draft: WorkspaceViewState, mode: SessionGroupBy) => void
  setOrderBy: (
    draft: WorkspaceViewState,
    mode: SessionOrderBy,
    initialOrders: Readonly<Record<string, readonly string[]>>,
  ) => void
  setGroupExpanded: (draft: WorkspaceViewState, key: string, expanded: boolean) => void
  retainAccountKeys: (draft: WorkspaceViewState, workspaceKeys: readonly string[]) => void
  syncSessionOrders: (
    draft: WorkspaceViewState,
    orders: Readonly<Record<string, readonly string[]>>,
  ) => void
  setSessionOrder: (
    draft: WorkspaceViewState,
    accountKey: string,
    order: readonly string[],
    initialOrders: Readonly<Record<string, readonly string[]>>,
  ) => void
  pinSessionOrder: (
    draft: WorkspaceViewState,
    sessionId: string,
    accountKeys: readonly string[],
    source: SessionOrderSource,
  ) => void
  placeForkOrder: (
    draft: WorkspaceViewState,
    childId: string,
    sourceId: string,
    accountKeys: readonly string[],
    source: SessionOrderSource,
  ) => void
  setArchivedFilter: (draft: WorkspaceViewState, filter: ArchivedFilter) => void
  /** Register one working directory, replacing any earlier record for the same path. */
  addWorkingDirectory: (draft: WorkspaceViewState, path: string, title: string) => void
  /** Drop one working-directory registration; physical files are untouched. */
  removeWorkingDirectory: (draft: WorkspaceViewState, path: string) => void
  /** Toggle relative-address piercing for one working directory. */
  setWorkingDirectoryPierce: (draft: WorkspaceViewState, path: string, pierce: boolean) => void
  /** Record one directory node's expansion. */
  setDirectoryExpanded: (draft: WorkspaceViewState, path: string, expanded: boolean) => void
  /** Apply a whole-subtree expansion sweep keyed by normalized path. */
  setDirectoryExpandedPaths: (draft: WorkspaceViewState, entries: Readonly<Record<string, boolean>>) => void
  /** Retarget one collapsed row at a chain level; the last level clears the override. */
  setChainTarget: (draft: WorkspaceViewState, rowPath: string, levelPath: string | undefined) => void
  /** Set one filesystem visibility choice for the directory tree. */
  setDirectoryFilter: (draft: WorkspaceViewState, key: 'hideHidden' | 'hideEmptyDirectories', value: boolean) => void
}

/** Copy read-only projections into the persisted mutable store representation. */
function copySessionOrders(
  orders: Readonly<Record<string, readonly string[]>>,
): Record<string, string[]> {
  return Object.fromEntries(Object.entries(orders).map(([key, order]) => [key, [...order]]))
}

/**
 * Create the workspace browser viewing store handle.
 * @returns the store handle (spec + type + identity + factory in one).
 */
export function createWorkspaceViewStore(): EngineStoreHandle<WorkspaceViewState, WorkspaceViewActions> {
  return defineStore({
    init: (): WorkspaceViewState => ({
      groupBy: 'workspace',
      orderBy: 'updated',
      groupExpansion: {},
      sessionOrderByAccount: {},
      archivedFilter: 'default',
      workingDirectories: [],
      directoryExpansion: {},
    }),
    persist: 'dsh.workspace.view.v6',
    actions: {
      setGroupBy: (d, mode: SessionGroupBy) => { d.groupBy = mode },
      setOrderBy: (d, mode: SessionOrderBy, initialOrders) => {
        if (mode === d.orderBy) return
        d.sessionOrderByAccount = mode === 'manual' ? copySessionOrders(initialOrders) : {}
        d.orderBy = mode
      },
      setGroupExpanded: (d, key: string, expanded: boolean) => { d.groupExpansion[key] = expanded },
      retainAccountKeys: (d, workspaceKeys: readonly string[]) => {
        const retained = new Set(workspaceKeys)
        d.groupExpansion = Object.fromEntries(
          Object.entries(d.groupExpansion).filter(([key]) => retained.has(key)),
        )
        d.sessionOrderByAccount = Object.fromEntries(
          Object.entries(d.sessionOrderByAccount).filter(([key]) => retained.has(key)),
        )
        delete (d as WorkspaceViewState & { sessionUpdatedAtByAccount?: unknown }).sessionUpdatedAtByAccount
      },
      syncSessionOrders: (d, orders) => {
        if (d.orderBy !== 'manual') return
        Object.assign(d.sessionOrderByAccount, copySessionOrders(orders))
      },
      setSessionOrder: (d, accountKey, order, initialOrders) => {
        if (d.orderBy === 'updated') d.sessionOrderByAccount = copySessionOrders(initialOrders)
        else Object.assign(d.sessionOrderByAccount, copySessionOrders(initialOrders))
        d.orderBy = 'manual'
        d.sessionOrderByAccount[accountKey] = [...order]
      },
      pinSessionOrder: (d, sessionId, accountKeys, source) => {
        const selected = new Set(accountKeys)
        d.sessionOrderByAccount = Object.fromEntries(Object.entries(source.members).map(([key, members]) => {
          const order = reconcileManualOrder(members, d.sessionOrderByAccount[key], source.summaries, source.rowState)
          return [key, selected.has(key) ? [sessionId, ...order.filter(id => id !== sessionId)] : order]
        }))
      },
      placeForkOrder: (d, childId, sourceId, accountKeys, source) => {
        if (d.orderBy !== 'manual') return
        const selected = new Set(accountKeys)
        for (const [key, members] of Object.entries(source.members)) {
          if (!selected.has(key) || d.sessionOrderByAccount[key]?.includes(childId)) continue
          const order: string[] = reconcileManualOrder(members, d.sessionOrderByAccount[key], source.summaries, source.rowState)
            .filter(id => id !== childId)
          const at = order.indexOf(sourceId)
          if (at === -1) continue
          d.sessionOrderByAccount[key] = [...order.slice(0, at), childId, ...order.slice(at)]
        }
      },
      setArchivedFilter: (d, filter: ArchivedFilter) => { d.archivedFilter = filter },
      addWorkingDirectory: (d, path, title) => {
        const key = normalizedDirectoryPath(path)
        const directories = d.workingDirectories ?? []
        const existing = directories.find(record => normalizedDirectoryPath(record.path) === key)
        d.workingDirectories = existing === undefined
          ? [...directories, {
            id: `wd-${directories.length + 1}-${Date.now().toString(36)}`,
            path: key, title, createdAt: new Date().toISOString(), pierceRelative: false,
          }]
          : directories.map(record => record === existing ? { ...record, path: key, title } : record)
      },
      removeWorkingDirectory: (d, path) => {
        const key = normalizedDirectoryPath(path)
        d.workingDirectories = (d.workingDirectories ?? []).filter(record => normalizedDirectoryPath(record.path) !== key)
      },
      setWorkingDirectoryPierce: (d, path, pierce) => {
        const key = normalizedDirectoryPath(path)
        d.workingDirectories = (d.workingDirectories ?? []).map(record =>
          normalizedDirectoryPath(record.path) === key ? { ...record, pierceRelative: pierce } : record)
      },
      setDirectoryExpanded: (d, path, expanded) => {
        d.directoryExpansion = { ...(d.directoryExpansion ?? {}), [normalizedDirectoryPath(path)]: expanded }
      },
      setDirectoryExpandedPaths: (d, entries) => {
        d.directoryExpansion = { ...(d.directoryExpansion ?? {}), ...entries }
      },
      setDirectoryFilter: (d, key, value) => {
        d.directoryFilter = { ...(d.directoryFilter ?? {}), [key]: value }
      },
      setChainTarget: (d, rowPath, levelPath) => {
        const key = normalizedDirectoryPath(rowPath)
        const next = { ...(d.chainTargets ?? {}) }
        if (levelPath === undefined) delete next[key]
        else next[key] = normalizedDirectoryPath(levelPath)
        d.chainTargets = next
      },
    },
  })
}

/** The bound write set of one viewing-store instance (what the UiWorkspace service drives). */
export type WorkspaceViewStoreActions = ReturnType<ReturnType<typeof createWorkspaceViewStore>['create']>['actions']
