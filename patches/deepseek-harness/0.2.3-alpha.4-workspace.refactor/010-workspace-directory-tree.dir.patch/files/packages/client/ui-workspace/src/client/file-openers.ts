/**
 * Optional file-open behaviours contributed by client plugins.
 *
 * The unified workspace tree renders file leaves; what "open" means for a file
 * is decided per extension by whoever can serve it (a doc server, the system
 * player, an editor plugin, an agent). A plugin that can open a set of
 * extensions registers a contribution here; the sidebar file row and the
 * session file menu resolve their items through `matchFor`. The registry owns
 * no persistence and no business state: an absent plugin simply leaves the
 * menu without that entry instead of failing.
 *
 * Structurally isomorphic to `SessionFilters` in this package — same Service
 * shape, snapshot publishing, and registration-boundary validation — so the
 * two read alike.
 */
import { Service } from '@deepseek-ai/cordis'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** One open action's target. A sidebar tree row has no session identity. */
export interface FileOpenerTarget {
  /** Absolute file path in Host spelling. */
  readonly path: string
  /** File base name. */
  readonly name: string
  /** Lowercased extension with its dot, e.g. `.html`; `''` when none. */
  readonly extension: string
  /** Nearest registered working directory at or above the file, per the block/pierce rules; `undefined` when none. */
  readonly workingRoot: string | undefined
  /** Session identity when the target came from a session-side file menu; `undefined` for sidebar tree rows. */
  readonly sessionId: SessionId | undefined
}

/** One "open with" behaviour, dispatched by file extension. */
export interface FileOpenerContribution {
  /** Stable identity; must be unique across contributions. */
  readonly id: string
  /** Localized menu label, evaluated on every render so locale changes land. */
  readonly label: () => string
  /** Key of the context-menu icon glyph; omitted renders no icon. */
  readonly iconKey?: string
  /** Lowercased extensions with dot this opener claims. Empty means fallback: it matches any file. */
  readonly extensions: readonly string[]
  /** Sort order; lower appears first. */
  readonly order: number
  /** Whether this opener applies to the target (may inspect content, siblings, or platform). */
  readonly available: (target: FileOpenerTarget) => boolean
  /** Execute. A rejection is a visible failure; the menu shows `failureLabel`. */
  readonly run: (target: FileOpenerTarget) => void | Promise<void>
  /** Label shown when `run` rejects; omitted falls back to the framework default. */
  readonly failureLabel?: () => string
}

/** Validate one contribution at the registration boundary. */
function assertContribution(value: FileOpenerContribution): void {
  if (typeof value.id !== 'string' || value.id.length === 0) throw new Error('file opener requires a non-empty id')
  for (const key of ['label', 'available', 'run'] as const) {
    if (typeof value[key] !== 'function') throw new Error(`file opener "${value.id}" requires a ${key}() function`)
  }
  if (!Array.isArray(value.extensions)) throw new Error(`file opener "${value.id}" requires an extensions array`)
  if (typeof value.order !== 'number' || !Number.isFinite(value.order)) {
    throw new Error(`file opener "${value.id}" requires a finite numeric order`)
  }
  if (value.iconKey !== undefined && (typeof value.iconKey !== 'string' || value.iconKey.length === 0)) {
    throw new Error(`file opener "${value.id}" has an invalid iconKey`)
  }
}

/**
 * Registry of file-open behaviours. The browser and the session file menu
 * subscribe to one stable snapshot source and resolve matches per target;
 * plugins own their availability and execution.
 */
export class FileOpeners extends Service {
  static inject: string[] = []
  readonly openers = new Map<string, FileOpenerContribution>()
  readonly listeners = new Set<() => void>()
  snapshot: readonly FileOpenerContribution[] = []

  constructor(ctx: Context) {
    super(ctx, 'fileOpeners')
  }

  /** Register one contribution; the caller disposes it on plugin unload. */
  register(contribution: FileOpenerContribution): () => void {
    assertContribution(contribution)
    // A plugin reload (HMR, a re-applied client fiber) re-registers the same
    // id; the newest contribution wins.
    if (this.openers.has(contribution.id)) this.openers.delete(contribution.id)
    this.openers.set(contribution.id, contribution)
    this.publish()
    let active = true
    return () => {
      if (!active) return
      active = false
      if (this.openers.get(contribution.id) !== contribution) return
      this.openers.delete(contribution.id)
      this.publish()
    }
  }

  /** Every registered contribution, in ascending `order`. */
  list(): readonly FileOpenerContribution[] {
    return this.snapshot
  }

  /**
   * Contributions that claim the target's extension (or are fallbacks) and are
   * available for it, in ascending `order`.
   */
  matchFor(target: FileOpenerTarget): readonly FileOpenerContribution[] {
    return this.snapshot.filter(contribution =>
      (contribution.extensions.length === 0 || contribution.extensions.includes(target.extension))
      && contribution.available(target))
  }

  getSnapshot = (): readonly FileOpenerContribution[] => this.snapshot

  /** Subscribe to registry revisions (registration, disposal, plugin changes). */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Republish after plugin-owned state changed. */
  notify = (): void => { this.publish() }

  /** Rebuild the stable snapshot (order ascending) and notify every bound consumer. */
  private publish(): void {
    this.snapshot = [...this.openers.values()].sort((a, b) => a.order - b.order)
    for (const listener of [...this.listeners]) listener()
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Optional file-open behaviours contributed by client plugins. */
    fileOpeners: FileOpeners
  }
}