/** Night Cruising directory tree rows: one recursive list over {@link DirectoryNode}. */
import clsx from 'clsx'
import { IconFolderCloseRegular, IconFolderOpenRegular, IconTriangleRightFillRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { DirectoryNode } from '../directory-tree.ts'
import type { WorkspaceBrowserProps } from '../contract/slots.ts'
import css from './Rows.module.css'

/** One rendered directory row's interaction surface. */
export interface DirectoryTreeRowProps {
  readonly node: DirectoryNode
  /** Expand or collapse one normalized path. */
  readonly onToggle: (path: string, expanded: boolean) => void
}

/** Indentation step per depth level, in pixels. */
const DEPTH_STEP = 12

/**
 * Render one directory row and, when expanded, its children.
 * @param props - the node and the expansion writer.
 * @returns the row element, or a fragment carrying the children when expanded.
 */
export function DirectoryTreeRow({ node, onToggle }: DirectoryTreeRowProps) {
  const hasChildren = node.children.length > 0
  return (
    <>
      <div
        className={clsx(css.projectRow)}
        data-row-key={`directory:${node.path}`}
        data-directory-kind={node.kind}
        role="treeitem"
        aria-expanded={hasChildren ? node.expanded : undefined}
        aria-label={node.label}
        title={node.path}
        style={{ paddingInlineStart: node.depth * DEPTH_STEP }}
        onClick={hasChildren ? () => { onToggle(node.path, !node.expanded) } : undefined}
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
        <DirectoryTreeRow key={child.path} node={child} onToggle={onToggle} />
      ))}
    </>
  )
}

/**
 * Render the whole directory tree.
 * @param props - root nodes and the expansion writer.
 * @returns the tree body, or null when nothing is registered.
 */
export function DirectoryTree({ nodes, onToggle, t }: {
  readonly nodes: readonly DirectoryNode[]
  readonly onToggle: (path: string, expanded: boolean) => void
  readonly t: WorkspaceBrowserProps['t']
}) {
  if (nodes.length === 0) return null
  return (
    <div role="tree" aria-label={t('directoryTree.label')}>
      {nodes.map(node => <DirectoryTreeRow key={node.path} node={node} onToggle={onToggle} />)}
    </div>
  )
}