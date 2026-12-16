/**
 * Night Cruising unified workspace tree renderer (design doc 07 §3).
 *
 * Renders one {@link UnifiedTreeNode} hierarchy produced by `deriveUnifiedTree`.
 * Node kinds dispatch to the row components that match them so official rows
 * stay official (a DSH upgrade keeps maintaining them) and only the genuinely
 * new rows are Night Cruising's own:
 * - Workspace and "both" nodes reuse the official `ProjectRowItem` header and
 *   `SessionNodeItem` session rows;
 * - working-directory and virtual-directory nodes use the NC folder row with the
 *   `workingDirectory` menu (DSH has no directory-node equivalent);
 * - file nodes use {@link FileNodeItem}.
 *
 * Filesystem children are already folded into the tree by the data layer (from
 * the lazily loaded `entriesByPath`); this renderer only displays what it is
 * given and toggles expansion. Filtering presets are applied upstream.
 */
import { Fragment, useMemo, useId } from 'react'
import clsx from 'clsx'
import {
  IconCopyOutlineRegular, IconFolderCloseRegular, IconFolderOpenRegular, IconPlusOutlineRegular,
  IconTrashOutlineRegular, IconTriangleRightFillRegular, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { WorkspaceId, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { deriveGroups, type GroupNode, type SessionRowState } from '../tree.ts'
import type { SessionFilterMatch } from '../session-filters.ts'
import type { UnifiedTreeNode } from '../unified-tree.ts'
import type { WorkspaceBrowserProps } from '../contract/slots.ts'
import { ProjectRowItem, SessionNodeItem } from './Rows.tsx'
import { FileNodeItem } from './FileNodeItem.tsx'
import css from './Rows.module.css'

/** Indentation step per depth level, in pixels; matches the official rows. */
const DEPTH_STEP = 12

/**
 * The glyph a tail quick action shows. Each remembered action has its own
 * icon, so the row's tail states which command a click will run.
 */
export type QuickActionIcon =
  | 'expand-all' | 'expand-dirs' | 'new-subdir' | 'delete-child' | 'copy-absolute' | 'copy-relative'

/**
 * The facts a tail quick action needs from the row it runs on. A Workspace row
 * and a directory row both carry them, so one runner serves both.
 */
export interface QuickActionRow {
  readonly path: string
  readonly name: string
  readonly expanded: boolean
  readonly isDirectory: boolean
  readonly sessionCount: number
}

export interface UnifiedTreeProps {
  /** The derived unified tree roots. */
  readonly nodes: readonly UnifiedTreeNode[]
  /** Always-mounted Session list snapshot, for deriving the official group rows. */
  readonly list: SessionListState
  /** Workspaces in Host group order with browser-projected Session order. */
  readonly workspaces: readonly WorkspaceView[]
  /** Registry-global pin and archive sets plus the archived-visibility choice. */
  readonly rowState: SessionRowState
  /** Combined predicate over the available active plugin filters, if any. */
  readonly sessionFilterMatch?: SessionFilterMatch | undefined
  /** Unified session-status source; derived here so only this subtree re-renders on a status change. */
  readonly useSessionStatus: WorkspaceBrowserProps['useSessionStatus']
  /** Expand or collapse one normalized path (drives Sessions and filesystem children together). */
  readonly onToggle: (path: string, expanded: boolean) => void
  /** Registered working-directory paths, for the folder row's relative-address menu. */
  readonly roots: readonly string[]
  readonly currentId: string | undefined
  readonly now: number
  readonly home: string | undefined
  readonly t: WorkspaceBrowserProps['t']
  readonly useContextMenu: WorkspaceBrowserProps['useContextMenu']
  readonly useContextMenuOpener: WorkspaceBrowserProps['useContextMenuOpener']
  readonly renderSlot: WorkspaceBrowserProps['renderSlot']
  readonly renderFactorySlot: WorkspaceBrowserProps['renderFactorySlot']
  readonly useSessionAccess: WorkspaceBrowserProps['useSessionAccess']
  readonly useWorkspaceAccess: WorkspaceBrowserProps['useWorkspaceAccess']
  readonly open: (sessionId: SessionId) => void
  readonly startSession: (workspaceId?: WorkspaceId) => void
  readonly onSessionRenameRequest: (id: SessionId, title: string) => void
  /** Resolve and run the default file-open behaviour for a file row click. */
  readonly onOpenFile: (node: UnifiedTreeNode) => void
  /** The remembered quick action id, or null; directory rows render it as a tail icon. */
  readonly quickAction: string | null
  /** Run the remembered quick action against one row (directory or Workspace). */
  readonly onQuickRun: (row: QuickActionRow) => void
  /** Localized name of one quick action id, for the tail icon's tooltip. */
  readonly quickActionLabel: (id: string) => string
  /** The glyph for one quick action id; the tail shows the command's own icon. */
  readonly quickActionIcon: (id: string) => QuickActionIcon
}

/** One rendered row's menu bindings, threaded from the browser root. */
type Seats = Pick<UnifiedTreeProps,
  'useContextMenu' | 'useContextMenuOpener' | 'renderSlot' | 'renderFactorySlot'
  | 'useSessionAccess' | 'useWorkspaceAccess' | 'open' | 'startSession' | 'onSessionRenameRequest'
  | 'currentId' | 'now' | 'home' | 't' | 'onOpenFile' | 'quickAction' | 'onQuickRun' | 'quickActionLabel' | 'quickActionIcon'>

/**
 * Render one unified-tree node and, when expanded, its children.
 * @param props - the node, its depth, the expansion writer, the roots, and the seats.
 * @returns the row element, or a fragment carrying the children when expanded.
 */
function UnifiedTreeNodeRow({ node, depth, onToggle, roots, groupsByWorkspace, seats }: {
  readonly node: UnifiedTreeNode
  readonly depth: number
  readonly onToggle: (path: string, expanded: boolean) => void
  readonly roots: readonly string[]
  readonly groupsByWorkspace: ReadonlyMap<string, GroupNode>
  readonly seats: Seats
}) {
  const { getTriggerProps } = seats.useContextMenu()
  const menuOpener = useId()
  const menuOpen = seats.useContextMenuOpener(opener => opener === menuOpener)
  // Directory rows are rendersFS, so they stay expandable before their
  // filesystem children load — expanding is exactly what triggers the lazy fetch.
  const hasChildren = node.rendersFS || node.children.length > 0
  const indent = { paddingInlineStart: depth * DEPTH_STEP }

  if (node.isFile) {
    // The per-type open behaviour resolves through the fileOpeners registry the
    // browser root threads in; a file with no matching opener is a no-op. The
    // ncDirectoryFile menu target rides the same row's right-click trigger.
    const root = nearestRoot(node.path, roots)
    return (
      <FileNodeItem
        node={node}
        depth={depth}
        onOpen={seats.onOpenFile}
        menuTrigger={getTriggerProps({
          kind: 'ncDirectoryFile',
          value: { path: node.path, name: node.name, workingRoot: root },
        }, undefined, menuOpener)}
      />
    )
  }

  // Workspace and "both" nodes lead with the official Workspace header row.
  if (node.isWorkspace) {
    const group = groupsByWorkspace.get(node.workspaceId ?? '') ?? emptyGroup(node)
    const rowGroup: GroupNode = { ...group, expanded: node.expanded, containsCurrent: node.containsCurrent }
    return (
      <>
        <ProjectRowItem
          group={rowGroup}
          onToggle={() => onToggle(node.path, !node.expanded)}
          onCreate={workspaceId => seats.startSession(workspaceId)}
          containsCurrentDescendant={node.containsCurrent}
          home={seats.home}
          t={seats.t}
          useWorkspaceAccess={seats.useWorkspaceAccess}
          renderFactorySlot={seats.renderFactorySlot}
          useContextMenuOpener={seats.useContextMenuOpener}
          useContextMenu={seats.useContextMenu}
          {...(seats.quickAction === null ? {} : {
            quickAction: {
              glyph: quickActionGlyph(seats.quickActionIcon(seats.quickAction)),
              label: seats.quickActionLabel(seats.quickAction),
              run: () => seats.onQuickRun({
                path: node.path, name: node.name, expanded: node.expanded,
                isDirectory: node.isDirectory, sessionCount: node.sessionCount,
              }),
            },
          })}
        />
        {node.expanded && (
          <div role="group">
            {group.sessions.map(session => (
              <SessionNodeItem
                key={session.id}
                node={session}
                currentId={seats.currentId}
                now={seats.now}
                onOpen={seats.open}
                onRenameRequest={seats.onSessionRenameRequest}
                renderSlot={seats.renderSlot}
                renderFactorySlot={seats.renderFactorySlot}
                useContextMenu={seats.useContextMenu}
                useContextMenuOpener={seats.useContextMenuOpener}
                home={seats.home}
                useSessionAccess={seats.useSessionAccess}
                t={seats.t}
              />
            ))}
            {node.children.map(child => (
              <UnifiedTreeNodeRow
                key={child.path} node={child} depth={depth + 1}
                onToggle={onToggle} roots={roots} groupsByWorkspace={groupsByWorkspace} seats={seats}
              />
            ))}
          </div>
        )}
      </>
    )
  }

  // Working-directory and virtual-directory nodes: the NC folder row.
  const root = nearestRoot(node.path, roots)
  // workingDirectory menu rules key off directory status: registered → 'real',
  // virtual (rendersFS) level → 'virtual'. Plain path levels are not included.
  const ruleKind = node.isDirectory ? 'real' : 'virtual'
  return (
    <>
      <div
        className={clsx(css.projectRow, menuOpen && css.menuOpen)}
        data-row-key={`directory:${node.path}`}
        data-directory-kind={node.kind}
        role="treeitem"
        aria-expanded={hasChildren ? node.expanded : undefined}
        aria-label={node.name}
        title={node.path}
        style={indent}
        onClick={hasChildren ? () => onToggle(node.path, !node.expanded) : undefined}
        {...getTriggerProps({
          kind: 'workingDirectory',
          value: {
            path: node.targetPath, displayTitle: node.name, kind: ruleKind, root,
            hasHigherRoot: root !== undefined && roots.some(candidate => candidate !== root && candidate.length < root.length),
            ...(node.chain.length > 1 ? { chain: node.chain } : {}),
          },
        }, undefined, menuOpener)}
      >
        <span className={clsx(css.slot, node.containsCurrent && css.folderActive)}>
          {node.expanded ? <IconFolderOpenRegular /> : <IconFolderCloseRegular />}
        </span>
        <span className={clsx(css.slot, css.chevron, hasChildren ? undefined : css.visuallyHidden)}>
          <IconTriangleRightFillRegular className={clsx(css.arrow, node.expanded && css.arrowOpen)} />
        </span>
        <span className={css.projectText}>
          <span className={css.title}>
            {node.chain.length === 1
              ? node.name
              : node.chain.map((level, index) => (
                <Fragment key={level.path}>
                  {index > 0 && <span className={css.chainSeparator}>/</span>}
                  <span className={clsx(level.path === node.targetPath && css.chainActive)}>{level.name}</span>
                </Fragment>
              ))}
          </span>
        </span>
        {/* The remembered quick action rides the row's tail with its own glyph,
            so the row states which command a click runs; the tooltip names it. */}
        {seats.quickAction !== null && (
          <Tooltip label={seats.quickActionLabel(seats.quickAction)} side="top" delayMs={400} portal>
            <button
              type="button"
              className={css.quickAction}
              aria-label={seats.quickActionLabel(seats.quickAction)}
              onClick={(event) => {
                event.stopPropagation()
                seats.onQuickRun(node)
              }}
            >
              {quickActionGlyph(seats.quickActionIcon(seats.quickAction))}
            </button>
          </Tooltip>
        )}
      </div>
      {hasChildren && node.expanded && node.children.map(child => (
        <UnifiedTreeNodeRow
          key={child.path} node={child} depth={depth + 1}
          onToggle={onToggle} roots={roots} groupsByWorkspace={groupsByWorkspace} seats={seats}
        />
      ))}
    </>
  )
}

/** The glyph for one remembered quick action. */
function quickActionGlyph(icon: QuickActionIcon) {
  switch (icon) {
    case 'expand-all': return <IconTriangleRightFillRegular className={css.arrowOpen} />
    case 'expand-dirs': return <IconFolderOpenRegular />
    case 'new-subdir': return <IconPlusOutlineRegular />
    case 'delete-child': return <IconTrashOutlineRegular />
    case 'copy-absolute':
    case 'copy-relative': return <IconCopyOutlineRegular />
  }
}

function emptyGroup(node: UnifiedTreeNode): GroupNode {
  return {
    key: node.workspaceId ?? node.path, workspaceId: node.workspaceId, cwd: node.path,
    createdAt: 0, label: node.name, sessionCount: node.sessionCount,
    expanded: node.expanded, containsCurrent: node.containsCurrent, sessions: [],
  }
}

/** Nearest registered working directory at or above a path (child blocks higher). */
function nearestRoot(path: string, roots: readonly string[]): string | undefined {
  let best: string | undefined
  for (const root of roots) {
    if (root && path.startsWith(root + '/') && (best === undefined || root.length > best.length)) best = root
  }
  return best
}

/**
 * Render the whole unified tree.
 * @param props - the derived nodes, the official groups, and the browser seats.
 * @returns the tree body, or null when there is nothing to show.
 */
export function UnifiedTree(props: UnifiedTreeProps) {
  // Derive the official group rows here (not in the browser root) so the
  // session-status subscription and its re-renders stay inside this subtree.
  // Every Workspace is treated as expanded so deriveGroups fills each group's
  // Sessions; whether they show is driven by the unified node's own expansion,
  // not by groupExpansion.
  const statuses = props.useSessionStatus(snapshot => snapshot)
  const groups = useMemo(
    () => deriveGroups(props.list, props.workspaces, props.rowState, statuses, {
      expandedGroups: props.workspaces.map(workspace => workspace.workspaceId),
      ungroupedOrder: [],
    }, props.sessionFilterMatch),
    [props.list, props.workspaces, props.rowState, statuses, props.sessionFilterMatch],
  )
  const groupsByWorkspace = useMemo(() => {
    const map = new Map<string, GroupNode>()
    for (const group of groups) {
      if (group.workspaceId !== undefined) map.set(group.workspaceId, group)
    }
    return map
  }, [groups])
  const seats: Seats = {
    useContextMenu: props.useContextMenu, useContextMenuOpener: props.useContextMenuOpener,
    renderSlot: props.renderSlot, renderFactorySlot: props.renderFactorySlot,
    useSessionAccess: props.useSessionAccess, useWorkspaceAccess: props.useWorkspaceAccess,
    open: props.open, startSession: props.startSession, onSessionRenameRequest: props.onSessionRenameRequest,
    currentId: props.currentId, now: props.now, home: props.home, t: props.t, onOpenFile: props.onOpenFile,
    quickAction: props.quickAction, onQuickRun: props.onQuickRun, quickActionLabel: props.quickActionLabel,
    quickActionIcon: props.quickActionIcon,
  }
  if (props.nodes.length === 0) return null
  return (
    <div role="tree" aria-label={props.t('directoryTree.label')}>
      {props.nodes.map(node => (
        <UnifiedTreeNodeRow
          key={node.path} node={node} depth={0}
          onToggle={props.onToggle} roots={props.roots} groupsByWorkspace={groupsByWorkspace} seats={seats}
        />
      ))}
    </div>
  )
}