/**
 * Night Cruising working-directory context menu.
 *
 * One global quick-action memory records the last action the user ran for a
 * directory row; the menu marks that row and offers it again at the tail. The
 * memory is deliberately not per-directory: the requirement asks for one
 * remembered action everywhere.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { MenuContribution } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { relativePathUnder } from '@deepseek-ai/dsh-util-workspace-path'
import type { DirectoryNode } from './directory-tree.ts'
import type { RowToast } from './contract/slots.ts'
import { normalizedDirectoryPath, type WorkingDirectoryRegistry } from './working-directories.ts'
import type { WorkspaceFsBridge } from './workspace-fs.ts'

/** Browser-local persistence key for the single quick-action memory. */
export const QUICK_ACTION_STORE_KEY = 'dsh.nc.workspace-quick-action.v1'

/**
 * Actions the quick-action memory may record. Removing a working directory and
 * toggling piercing stay out: one is destructive and the other is a state, so
 * neither belongs behind a one-click tail item.
 */
export type QuickActionId =
  | 'nc-wd.expand-all' | 'nc-wd.expand-dirs' | 'nc-wd.new-subdir' | 'nc-wd.delete-child'
  | 'nc-wd.copy-absolute' | 'nc-wd.copy-relative'

/** Everything the menu needs from the surrounding browser. */
export interface WorkingDirectoryMenuHost {
  /** Derived directory rows for the current grouping. */
  readonly nodes: () => readonly DirectoryNode[]
  /** Registered working-directory paths, normalized. */
  readonly roots: () => readonly string[]
  /** The persisted registry, for relative-address rooting. */
  readonly registry: () => WorkingDirectoryRegistry
  readonly setExpandedPaths: (entries: Readonly<Record<string, boolean>>) => void
  readonly removeWorkingDirectory: (path: string) => void
  /** Register one Workspace's path as a working directory (the "convert" action). */
  readonly addWorkingDirectory: (path: string, title: string) => void
  /** Raise one transient notice through the shared overlay toast. */
  readonly notify: (toast: RowToast) => void
  /** Retarget one collapsed row at a chain level; the last level clears the override. */
  readonly setChainTarget: (rowPath: string, levelPath: string | undefined) => void
  readonly setPierce: (path: string, pierce: boolean) => void
  /** Optional filesystem bridge; its absence hides the two plugin-backed actions. */
  readonly filesystem: WorkspaceFsBridge
  /** Open the dialog for one directory operation. */
  readonly requestDirectoryAction: (action: 'mkdir' | 'remove', path: string, root: string, displayTitle: string) => void
  /** Open the dialog that creates a subdirectory and starts a Session in it. */
  readonly requestDirectorySession: (path: string, root: string, displayTitle: string) => void
  readonly localize: (key: string, params?: Record<string, string>) => string
}

/**
 * Whether every expandable node below one node is already expanded. A childless
 * row needs no expansion, so it never blocks the sweep from collapsing back.
 */
function fullyExpanded(node: DirectoryNode): boolean {
  return node.expanded && node.children.every(child => child.children.length === 0 || (child.expanded && fullyExpanded(child)))
}

/**
 * Register the working-directory menu contributions and the quick-action memory.
 * @param ctx - owning Client context.
 * @param host - browser-provided data and writers.
 * @returns the disposal of every registration plus the quick-action memory the
 * browser renders its tail icon from.
 */
export function registerWorkingDirectoryMenus(
  ctx: Context,
  host: WorkingDirectoryMenuHost,
): { dispose: () => void; quickAction: SnapshotStore<QuickActionId | null> } {
  const memory = createSnapshotStore<QuickActionId | null>(null, { persist: { name: QUICK_ACTION_STORE_KEY } })
  const t = (key: string, params?: Record<string, string>): string => host.localize(key, params)
  const find = (path: string): DirectoryNode | undefined => {
    const wanted = normalizedDirectoryPath(path)
    const walk = (nodes: readonly DirectoryNode[]): DirectoryNode | undefined => {
      for (const node of nodes) {
        if (node.path === wanted) return node
        const hit = walk(node.children)
        if (hit !== undefined) return hit
      }
      return undefined
    }
    return walk(host.nodes())
  }
  const remember = (id: QuickActionId): void => { memory.set(id) }
  /**
   * Mark one quick-capable row the way the design asks: the hand glyph in the
   * icon column plus a small "quick" suffix, instead of the framework's trailing
   * check. `marked` stays false so the framework renders no check of its own.
   */
  const quickRow = (id: QuickActionId, label: string): { label: string } =>
    memory.getSnapshot() === id ? { label: `${label} ${t('menu.wd.quickSuffix')}` } : { label }
  const sweep = (node: DirectoryNode, directoriesOnly: boolean): void => {
    const expand = !fullyExpanded(node)
    const entries: Record<string, boolean> = {}
    const visit = (current: DirectoryNode): void => {
      if (!directoriesOnly || current.children.length > 0) entries[current.path] = expand
      current.children.forEach(visit)
    }
    visit(node)
    host.setExpandedPaths(entries)
    remember(directoriesOnly ? 'nc-wd.expand-dirs' : 'nc-wd.expand-all')
  }
  const disposers: (() => void)[] = []
  /**
   * Register one directory contribution. A path that is BOTH a Workspace and a
   * registered working directory reaches the menu through the `workspace`
   * target (its row keeps the official Workspace header), so the same rules
   * are registered there too and resolve only for registered paths.
   */
  const register = (contribution: MenuContribution<'workingDirectory'>): void => {
    disposers.push(ctx.effect(() => ctx.contextMenus.register(contribution), `working-directory: ${contribution.id}`))
    // Spread the optional fields explicitly: exactOptionalPropertyTypes rejects
    // an explicit undefined on `observe`.
    const workspaceContribution: MenuContribution<'workspace'> = {
      id: `${contribution.id}:workspace`,
      target: 'workspace',
      order: contribution.order,
      resolve: (target, signal) => {
        if (!host.roots().some(root => normalizedDirectoryPath(root) === normalizedDirectoryPath(target.path))) return []
        // A Workspace target carries no directory facts; derive them from the
        // registry so the same rules resolve unchanged.
        const ruleKind = 'real' as const
        const root = host.roots().find(candidate => normalizedDirectoryPath(candidate) === normalizedDirectoryPath(target.path))
        return contribution.resolve({
          path: target.path, displayTitle: target.displayTitle, kind: ruleKind,
          root, hasHigherRoot: false,
        }, signal)
      },
    }
    disposers.push(ctx.effect(() => ctx.contextMenus.register(workspaceContribution), `working-directory: ${workspaceContribution.id}`))
  }
  // A Workspace row offers the conversion that layers the directory attribute
  // onto its own path; once registered the node renders its filesystem.
  disposers.push(ctx.effect(() => ctx.contextMenus.register({
    id: 'nc-wd.convert', target: 'workspace', order: 250,
    resolve: ({ path, displayTitle }) => {
      if (host.roots().some(root => normalizedDirectoryPath(root) === normalizedDirectoryPath(path))) return []
      return [{
        id: 'nc-wd.convert-to-working-directory', label: t('menu.wd.convertToWorkingDirectory'),
        icon: { key: 'workspace.copy' },
        run: () => {
          host.addWorkingDirectory(path, displayTitle)
          host.notify({ kind: 'workingDirectoryAdded', path, converted: true })
        },
      }]
    },
  }), 'working-directory: nc-wd.convert'))
  // A collapsed chain row lists its levels so the operator can retarget the row
  // at any of them; the last level is the default and clears the override.
  register({
    id: 'nc-wd.chain', target: 'workingDirectory', order: 90,
    resolve: ({ path, chain }) => {
      if (chain === undefined || chain.length < 2) return []
      return chain.map((level, index) => ({
        id: `nc-wd.chain-level-${index}`,
        label: level.name,
        marked: level.path === path,
        run: () => { host.setChainTarget(path, index === chain.length - 1 ? undefined : level.path) },
      }))
    },
  })
  register({
    id: 'nc-wd.expand', target: 'workingDirectory', order: 100,
    resolve: ({ path }) => {
      const node = find(path)
      if (node === undefined || node.children.length === 0) return []
      return [
        { id: 'nc-wd.expand-all', ...quickRow('nc-wd.expand-all', t('menu.wd.expandAll')),
          run: () => { sweep(node, false) } },
        { id: 'nc-wd.expand-dirs', ...quickRow('nc-wd.expand-dirs', t('menu.wd.expandDirs')),
          run: () => { sweep(node, true) } },
      ]
    },
  })
  register({
    id: 'nc-wd.paths', target: 'workingDirectory', order: 400,
    resolve: ({ path, root, hasHigherRoot }) => {
      const relative = root === undefined ? undefined : relativePathUnder(root, path)
      return [
        { id: 'nc-wd.copy-absolute', ...quickRow('nc-wd.copy-absolute', t('menu.wd.copyAbsolute')),
          run: () => { void writeClipboard(path).then(() => { remember('nc-wd.copy-absolute') }) } },
        ...(relative === undefined ? [] : [{
          id: 'nc-wd.copy-relative', ...quickRow('nc-wd.copy-relative', t('menu.wd.copyRelative')),
          run: () => { void writeClipboard(relative).then(() => { remember('nc-wd.copy-relative') }) },
        }]),
        ...(hasHigherRoot ? [{
          id: 'nc-wd.pierce-relative', label: t('menu.wd.pierceRelative'),
          run: () => {
            const record = host.registry().directories.find(entry => normalizedDirectoryPath(entry.path) === normalizedDirectoryPath(root ?? path))
            host.setPierce(root ?? path, record?.pierceRelative !== true)
          },
        }] : []),
      ]
    },
  })
  register({
    id: 'nc-wd.create', target: 'workingDirectory', order: 200,
    resolve: ({ path, root, displayTitle }) => {
      if (!host.filesystem.available()) return []
      return [
        {
          id: 'nc-wd.new-subdir', ...quickRow('nc-wd.new-subdir', t('menu.wd.newSubdir')),
          run: () => { host.requestDirectoryAction('mkdir', path, root ?? path, displayTitle) },
        },
        // A compound action: create the directory, then start a Session in it.
        // It never enters the quick-action memory, since one click cannot
        // express the two-step outcome.
        {
          id: 'nc-wd.new-subdir-session', label: t('menu.wd.newSubdirSession'),
          run: () => { host.requestDirectorySession(path, root ?? path, displayTitle) },
        },
      ]
    },
  })
  register({
    id: 'nc-wd.delete', target: 'workingDirectory', order: 310,
    resolve: ({ path, root, displayTitle, kind }) => {
      if (!host.filesystem.available()) return []
      // The requirement offers physical deletion only for a row that is not a
      // registered working directory and holds no Session anywhere below it.
      const node = find(path)
      if (kind === 'real' || (node?.sessionCount ?? 0) > 0) return []
      const quick = quickRow('nc-wd.delete-child', t('menu.wd.deleteChild'))
      return [{
        id: 'nc-wd.delete-child', label: quick.label, icon: { key: 'workspace.delete' },
        danger: true, separatorBefore: true,
        run: () => { host.requestDirectoryAction('remove', path, root ?? path, displayTitle) },
      }]
    },
  })
  register({
    id: 'nc-wd.remove', target: 'workingDirectory', order: 300,
    resolve: ({ path, kind }) => kind === 'real' ? [{
      id: 'nc-wd.remove-working-directory', label: t('menu.wd.removeWorkingDirectory'), icon: { key: 'workspace.delete' }, danger: true, separatorBefore: true,
      run: () => { host.removeWorkingDirectory(path) },
    }] : [],
  })
  // The tail quick item re-runs whatever the memory holds, against the clicked row.
  register({
    id: 'nc-wd.quick', target: 'workingDirectory', order: 900,
    resolve: ({ path, root, displayTitle, kind }) => {
      const remembered = memory.getSnapshot()
      if (remembered === null) return []
      const label = {
        'nc-wd.expand-all': t('menu.wd.expandAll'), 'nc-wd.expand-dirs': t('menu.wd.expandDirs'),
        'nc-wd.new-subdir': t('menu.wd.newSubdir'), 'nc-wd.delete-child': t('menu.wd.deleteChild'),
        'nc-wd.copy-absolute': t('menu.wd.copyAbsolute'), 'nc-wd.copy-relative': t('menu.wd.copyRelative'),
      }[remembered]
      if (label === undefined) return []
      const node = find(path)
      const run = (): void => {
        if (node === undefined) return
        if (remembered === 'nc-wd.expand-all') sweep(node, false)
        else if (remembered === 'nc-wd.expand-dirs') sweep(node, true)
        else if (remembered === 'nc-wd.new-subdir') host.requestDirectoryAction('mkdir', path, root ?? path, displayTitle)
        else if (remembered === 'nc-wd.delete-child' && kind !== 'real' && (node?.sessionCount ?? 0) === 0) {
          host.requestDirectoryAction('remove', path, root ?? path, displayTitle)
        } else if (remembered === 'nc-wd.copy-absolute') void writeClipboard(path)
        else if (remembered === 'nc-wd.copy-relative' && root !== undefined) void writeClipboard(relativePathUnder(root, path) ?? path)
      }
      return [{ id: 'nc-wd.quick', label: t('menu.wd.quick', { action: label }), separatorBefore: true, run }]
    },
  })
  return { dispose: () => { for (const dispose of disposers) dispose() }, quickAction: memory }
}
