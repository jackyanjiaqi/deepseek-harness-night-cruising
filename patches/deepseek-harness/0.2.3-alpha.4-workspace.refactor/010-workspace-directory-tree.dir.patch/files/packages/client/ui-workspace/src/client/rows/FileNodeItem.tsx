/**
 * Night Cruising unified-tree file row: the leaf row for one filesystem file.
 *
 * A file is a leaf (design doc 07 §3): it never expands. Its independent menu
 * and the per-type open behaviour (requirement 02 L39-53 — html site entry,
 * md/png document server, code editor, structured config, executable, media)
 * attach through the `fileOpeners` registry and the `ncDirectoryFile` menu
 * target in the file-openers step; this row provides the leaf surface and the
 * click hook they bind to.
 */
import type { ContextMenuTriggerProps } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { UnifiedTreeNode } from '../unified-tree.ts'
import css from './Rows.module.css'

/** Indentation step per depth level, in pixels; matches the directory rows. */
const DEPTH_STEP = 12

export interface FileNodeItemProps {
  readonly node: UnifiedTreeNode
  readonly depth: number
  /** Open this file through the resolved file-openers contribution. */
  readonly onOpen: (node: UnifiedTreeNode) => void
  /** Context-menu trigger props for the `ncDirectoryFile` target; spread on the row. */
  readonly menuTrigger?: ContextMenuTriggerProps
}

/**
 * Render one file leaf row.
 * @param props - the file node, its depth, and the open action.
 * @returns the row element.
 */
export function FileNodeItem({ node, depth, onOpen, menuTrigger }: FileNodeItemProps) {
  return (
    <div
      className={css.projectRow}
      data-row-key={`file:${node.path}`}
      data-directory-kind="file"
      role="treeitem"
      aria-label={node.name}
      title={node.path}
      style={{ paddingInlineStart: depth * DEPTH_STEP }}
      onClick={() => onOpen(node)}
      {...menuTrigger}
    >
      <span className={css.projectText}>
        <span className={css.title}>{node.name}</span>
      </span>
    </div>
  )
}