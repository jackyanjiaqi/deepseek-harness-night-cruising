/**
 * The file-open context menu (design doc 07 §5, design doc 03 §5.2).
 *
 * A sidebar file row (`ncDirectoryFile`) or a session file menu (`file`)
 * resolves its "open with" items through the fileOpeners registry: one parent
 * row whose children are the registered openers that claim the file's
 * extension. A file no opener claims simply gets no menu, so an absent plugin
 * never leaves a dead entry behind.
 *
 * Order 250 keeps the unified "open with" family ahead of the doc-server's own
 * locate action (order 300) on the session file menu.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { MenuAction } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { FileOpenersHookHost } from './file-openers-hooks.ts'
import type { FileOpenerTarget } from './file-openers.ts'
import { extensionOf } from './file-openers-hooks.ts'

/** Basename of a path (the last segment), for the session file menu target. */
function baseName(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return cut >= 0 && cut < path.length - 1 ? path.slice(cut + 1) : path
}

/**
 * Register the file-open menu contributions. Returns a disposer that removes
 * every registration.
 * @param ctx - client root context (owns `contextMenus` and `fileOpeners`).
 * @param host - localization shared with the built-in hooks.
 * @returns disposer.
 */
export function registerFileOpenMenus(ctx: Context, host: FileOpenersHookHost): () => void {
  const t = (key: string, params?: Record<string, string>): string => host.localize(key, params)
  const disposers: (() => void)[] = []

  const resolveOpeners = (target: FileOpenerTarget): MenuAction[] => {
    const matches = host.registry.matchFor(target)
    if (matches.length === 0) return []
    return [{
      id: 'nc-file-open',
      label: t('fileOpeners.menuLabel'),
      separatorBefore: true,
      children: matches.map(opener => ({
        id: `nc-file-open-item-${opener.id}`,
        label: opener.label(),
        run: () => opener.run(target),
        ...(opener.failureLabel === undefined ? {} : { failureLabel: opener.failureLabel() }),
      })),
    }]
  }

  // Sidebar directory-tree file rows: no session identity, workingRoot carried.
  disposers.push(ctx.effect(() => ctx.contextMenus.register({
    id: 'nc-file-open.sidebar',
    target: 'ncDirectoryFile',
    order: 250,
    resolve: ({ path, name, workingRoot }) => resolveOpeners({
      path, name, extension: extensionOf(name), workingRoot, sessionId: undefined,
    }),
  }), 'workspace: file open menu (sidebar)'))

  // Session file menu: session identity present, working directory not carried.
  disposers.push(ctx.effect(() => ctx.contextMenus.register({
    id: 'nc-file-open.session',
    target: 'file',
    order: 250,
    resolve: ({ sessionId, path }) => resolveOpeners({
      path, name: baseName(path), extension: extensionOf(path), workingRoot: undefined, sessionId,
    }),
  }), 'workspace: file open menu (session)'))

  return () => {
    for (const dispose of disposers) dispose()
  }
}
