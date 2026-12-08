/**
 * The six built-in file-open behaviours (design doc 07 §5, requirement 02 L39-53).
 *
 * Each hook claims a set of extensions and resolves "open" through a base
 * capability that already exists in the product:
 * - `.htm .html`            — serve the file's directory and jump to the page (doc-server root mode);
 * - `.md .doc .png` (+ family) — locate the file in a doc server rooted at its startup directory;
 * - `.m4v .ogg .mkv .mp3`  — hand the path to the system player (desktopFiles Remote);
 * - code / structured config / executable — registered interface + placeholder run (no built-in
 *   editor / project contract / agent launcher yet).
 *
 * The document-service hooks talk to the doc-server control routes over HTTP
 * (same origin as the Client); the doc-server plugin owns those routes and the
 * directory-rooted instances they start. Nothing here persists state.
 */
import type { DesktopFileOpenRequest } from '@deepseek-ai/dsh-api-remotes/client'
import type { FileOpenerContribution, FileOpenerTarget, FileOpeners } from './file-openers.ts'
import { nearestWorkingDirectoryRoot } from './unified-tree.ts'

/** Lowercased extension with dot, e.g. `.html`; `''` when the name has none. */
function extensionOf(name: string): string {
  const base = String(name ?? '')
  const slash = Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\'))
  const file = base.slice(slash + 1)
  const dot = file.lastIndexOf('.')
  return dot <= 0 ? '' : file.slice(dot).toLowerCase()
}

/** The directory a file is served from: its nearest working-directory root, else its own folder. */
function startupDirectory(target: FileOpenerTarget, roots: readonly string[]): string {
  return nearestWorkingDirectoryRoot(target.path, roots) ?? parentDirectory(target.path)
}

/** Direct parent of a normalized path, or the path itself at a root. */
function parentDirectory(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return cut > 0 ? path.slice(0, cut) : path
}

/** POST one doc-server control route; the plugin owns the routes and their errors. */
async function docServerRequest(path: string, body: Record<string, unknown>): Promise<{ ok: boolean; error?: string; server?: { currentUrl?: string; url?: string } }> {
  const response = await fetch(`/doc-server/api/${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const payload = await response.json().catch(() => ({})) as { ok?: boolean; error?: string; server?: { currentUrl?: string; url?: string } }
  if (!response.ok || payload.ok === false) {
    return { ok: false, error: payload.error ?? `HTTP ${response.status}` }
  }
  // `server` is omitted rather than set to undefined: exactOptionalPropertyTypes
  // rejects an explicit undefined on an optional field.
  return payload.server === undefined ? { ok: true } : { ok: true, server: payload.server }
}

/** Locate a file in a directory-rooted doc server and open the result in a new tab. */
async function locateAndOpen(root: string, file: string): Promise<void> {
  const result = await docServerRequest('locate-root', { directory: root, file })
  if (!result.ok) throw new Error(result.error ?? 'doc-server locate failed')
  const url = result.server?.currentUrl || result.server?.url
  if (url === undefined || url === '') throw new Error('doc-server returned no URL')
  window.open(url, '_blank', 'noopener')
}

/** Everything the hooks need from the surrounding browser. */
export interface FileOpenersHookHost {
  /** The registry the hooks register into; owned by the browser composition. */
  readonly registry: FileOpeners
  /** Registered working-directory paths, for rooting a file's document server. */
  readonly roots: () => readonly string[]
  /** Localized label / failure copy. */
  readonly localize: (key: string, params?: Record<string, string>) => string
  /** The desktopFiles Remote namespace, when the Host exposes one. */
  readonly desktopFiles: {
    open(request: DesktopFileOpenRequest, signal?: AbortSignal): Promise<{ ok: boolean }>
  } | undefined
}

/**
 * Register the six built-in file-open behaviours. Returns a disposer that
 * removes every contribution.
 * @param host - the registry, roots, localization, and the optional desktopFiles Remote.
 * @returns disposer.
 */
export function registerFileOpenersHooks(host: FileOpenersHookHost): () => void {
  const t = (key: string, params?: Record<string, string>): string => host.localize(key, params)
  const disposers: (() => void)[] = []
  const register = (contribution: FileOpenerContribution): void => {
    disposers.push(host.registry.register(contribution))
  }

  // .htm .html — serve the file's directory and jump to the page.
  register({
    id: 'nc-file-open.html',
    label: () => t('fileOpeners.html'),
    extensions: ['.htm', '.html'],
    order: 100,
    available: () => true,
    run: (target) => locateAndOpen(startupDirectory(target, host.roots()), target.path),
    failureLabel: () => t('fileOpeners.failed'),
  })

  // .md .doc .png (+ family) — locate in a doc server rooted at the startup directory.
  register({
    id: 'nc-file-open.document',
    label: () => t('fileOpeners.document'),
    extensions: ['.md', '.markdown', '.doc', '.docx', '.png', '.apng', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.avif', '.ico', '.txt', '.pdf', '.pptx'],
    order: 110,
    available: () => true,
    run: (target) => locateAndOpen(startupDirectory(target, host.roots()), target.path),
    failureLabel: () => t('fileOpeners.failed'),
  })

  // .m4v .ogg .mkv .mp3 — hand the path to the system player.
  register({
    id: 'nc-file-open.media',
    label: () => t('fileOpeners.media'),
    extensions: ['.m4v', '.ogg', '.mkv', '.mp3', '.mp4', '.wav', '.flac', '.avi', '.mov', '.webm'],
    order: 120,
    available: () => host.desktopFiles !== undefined,
    run: async (target) => {
      const desktopFiles = host.desktopFiles
      if (desktopFiles === undefined) throw new Error(t('fileOpeners.noDesktop'))
      const result = await desktopFiles.open({ path: target.path })
      if (!result.ok) throw new Error(t('fileOpeners.failed'))
    },
    failureLabel: () => t('fileOpeners.failed'),
  })

  // Code files — registered interface + placeholder (no built-in editor yet).
  register({
    id: 'nc-file-open.code',
    label: () => t('fileOpeners.code'),
    extensions: ['.h', '.c', '.java', '.py', '.mjs', '.js', '.ts', '.rs', '.go', '.rb', '.cpp', '.hpp', '.cs', '.swift', '.kt', '.sh', '.css', '.scss', '.html.vue'],
    order: 200,
    available: () => true,
    run: () => { throw new Error(t('fileOpeners.placeholder')) },
    failureLabel: () => t('fileOpeners.placeholder'),
  })

  // Structured config — registered interface + placeholder (no project contract yet).
  register({
    id: 'nc-file-open.config',
    label: () => t('fileOpeners.config'),
    extensions: ['.json', '.jsonl', '.xml', '.plist', '.yml', '.yaml', '.toml', '.ini'],
    order: 210,
    available: () => true,
    run: () => { throw new Error(t('fileOpeners.placeholder')) },
    failureLabel: () => t('fileOpeners.placeholder'),
  })

  // Executables — registered interface + placeholder (agent-side discovery later).
  register({
    id: 'nc-file-open.executable',
    label: () => t('fileOpeners.executable'),
    extensions: ['.exe', '.bsh', '.bin'],
    order: 220,
    available: () => true,
    run: () => { throw new Error(t('fileOpeners.placeholder')) },
    failureLabel: () => t('fileOpeners.placeholder'),
  })

  return () => {
    for (const dispose of disposers) dispose()
  }
}

/** Re-exported so the menu contribution and the row click resolve one extension spelling. */
export { extensionOf }
