/** Night Cruising directory tree rows: one recursive list over {@link DirectoryNode}. */
import { useId } from 'react'
import clsx from 'clsx'
import { IconFolderCloseRegular, IconFolderOpenRegular, IconTriangleRightFillRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { DirectoryNode } from '../directory-tree.ts'
import { nearestWorkingDirectoryRoot } from '../directory-tree.ts'
import type { WorkspaceBrowserProps } from '../contract/slots.ts'
import css from './Rows.module.css'

/** One rendered directory row's interaction surface. */
export interface DirectoryTreeRowProps {
  readonly node: DirectoryNode
  /** Expand or collapse one normalized path. */
  readonly onToggle: (path: string, expanded: boolean) => void
  /** Registered working-directory paths used to root a relative address. */
  readonly roots: readonly string[]
  useContextMenu: WorkspaceBrowserProps['useContextMenu']
  useContextMenuOpener: WorkspaceBrowserProps['useContextMenuOpener']
}

/** Indentation step per depth level, in pixels. */
const DEPTH_STEP = 12

/**
 * Render one directory row and, when expanded, its children.
 * @param props - the node, the expansion writer, and the menu bindings.
 * @returns the row element, or a fragment carrying the children when expanded.
 */
export function DirectoryTreeRow({ node, onToggle, roots, useContextMenu, useContextMenuOpener }: DirectoryTreeRowProps) {
  const hasChildren = node.children.length > 0
  const { getTriggerProps } = useContextMenu()
  // The row's gesture and its button share one opener id, so a menu for the same
  // directory opened elsewhere leaves this row unchanged.
  const menuOpener = useId()
  const menuOpen = useContextMenuOpener(opener => opener === menuOpener)
  const root = nearestWorkingDirectoryRoot(node.path, roots)
  const hasHigherRoot = root !== undefined && roots.some(candidate => candidate !== root && candidate.length < root.length)
  return (
    <>
      <div
        className={clsx(css.projectRow, menuOpen && css.menuOpen)}
        data-row-key={`directory:${node.path}`}
        data-directory-kind={node.kind}
        role="treeitem"
        aria-expanded={hasChildren ? node.expanded : undefined}
        aria-label={node.label}
        title={node.path}
        style={{ paddingInlineStart: node.depth * DEPTH_STEP }}
        onClick={hasChildren ? () => { onToggle(node.path, !node.expanded) } : undefined}
        {...getTriggerProps({
          kind: 'workingDirectory',
          value: { path: node.path, displayTitle: node.label, kind: node.kind, root, hasHigherRoot },
        }, undefined, menuOpener)}
      >
        <span className={clsx(css.slot, node.containsCurrent && css.folderActive)}>
          {node.expanded ? <IconFolderOpenRegular /> : <IconFolderCloseRegular />}
        </span>
        <span className={clsx(css.slot, css.chevron, hasChildren ? undefined : css.visuallyHidden)}>
          <IconTriangleRightFillRegular className={clsx(css.arrow, node.expanded && css.arrowOpen)} />
        </span>
        <span className={css.projectText}>
          <span className={css.title}>{node.label}</span>
        </span>
      </div>
      {hasChildren && node.expanded && node.children.map(child => (
        <DirectoryTreeRow
          key={child.path} node={child} onToggle={onToggle} roots={roots}
          useContextMenu={useContextMenu} useContextMenuOpener={useContextMenuOpener}
        />
      ))}
    </>
  )
}

/**
 * Render the whole directory tree.
 * @param props - root nodes, the expansion writer, the menu bindings, and the roots.
 * @returns the tree body, or null when nothing is registered.
 */
export function DirectoryTree({ nodes, onToggle, roots, t, useContextMenu, useContextMenuOpener }: {
  readonly nodes: readonly DirectoryNode[]
  readonly onToggle: (path: string, expanded: boolean) => void
  readonly roots: readonly string[]
  readonly t: WorkspaceBrowserProps['t']
  readonly useContextMenu: WorkspaceBrowserProps['useContextMenu']
  readonly useContextMenuOpener: WorkspaceBrowserProps['useContextMenuOpener']
}) {
  if (nodes.length === 0) return null
  return (
    <div role="tree" aria-label={t('directoryTree.label')}>
      {nodes.map(node => (
        <DirectoryTreeRow
          key={node.path} node={node} onToggle={onToggle} roots={roots}
          useContextMenu={useContextMenu} useContextMenuOpener={useContextMenuOpener}
        />
      ))}
    </div>
  )
}