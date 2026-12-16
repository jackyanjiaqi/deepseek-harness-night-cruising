/**
 * Optional Session visibility filters contributed by client plugins.
 *
 * The Workspace browser owns ordering, grouping, archive visibility and the
 * view-options menu. A plugin that can answer "should this Session show up in
 * the sidebar right now?" registers a contribution here and the browser adds a
 * checkable row to its existing Filter sessions section. The registry owns no
 * persistence and no business state: an inactive filter costs one predicate
 * call per derivation, and a plugin that is absent (or an official DSH build
 * without this service) simply leaves the menu unchanged.
 */
import { Service } from '@deepseek-ai/cordis'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'

/** One optional, named Session filter offered in the view-options menu. */
export interface SessionFilterContribution {
  /** Stable identity; must be unique across contributions. */
  id: string
  /** Localized menu label, evaluated on every render so locale changes land. */
  label: () => string
  /** Key of the `sidebar.workspaces.filterIcon` glyph; omitted renders no icon. */
  iconKey?: string
  /** Whether the option should appear at all (for example: any linked Session exists). */
  available: () => boolean
  /** Whether the filter is currently narrowing the list. */
  active: () => boolean
  /** Toggle the owning plugin's state; the registry republishes afterwards. */
  setActive: (active: boolean) => void
  /** Row test; called only while the filter is available and active. */
  matches: (session: SessionSummary) => boolean
  /** Optional change source; fires when availability, activity or matches change. */
  subscribe?: (listener: () => void) => () => void
}

/** A predicate every active available contribution must accept for one Session. */
export type SessionFilterMatch = (session: SessionSummary) => boolean

/** Validate one contribution at the registration boundary. */
function assertContribution(value: SessionFilterContribution): void {
  if (typeof value.id !== 'string' || value.id.length === 0) throw new Error('session filter requires a non-empty id')
  for (const key of ['label', 'available', 'active', 'setActive', 'matches'] as const) {
    if (typeof value[key] !== 'function') throw new Error(`session filter "${value.id}" requires a ${key}() function`)
  }
  if (value.iconKey !== undefined && (typeof value.iconKey !== 'string' || value.iconKey.length === 0)) {
    throw new Error(`session filter "${value.id}" has an invalid iconKey`)
  }
}

/**
 * Registry of optional Session filters. The browser subscribes to one stable
 * snapshot source and re-derives rows; plugins own their active state and
 * persistence.
 */
export class SessionFilters extends Service {
  static inject: string[] = []
  readonly filters = new Map<string, { contribution: SessionFilterContribution; off?: () => void }>()
  readonly listeners = new Set<() => void>()
  snapshot: readonly SessionFilterContribution[] = []

  constructor(ctx: Context) {
    super(ctx, 'sessionFilters')
  }

  /** Register one contribution; the caller disposes it on plugin unload. */
  register(contribution: SessionFilterContribution): () => void {
    assertContribution(contribution)
    // A plugin reload (HMR, a re-applied client fiber) re-registers the same
    // id; the newest contribution wins so its store is the one the menu reads.
    const previous = this.filters.get(contribution.id)
    if (previous !== undefined) {
      previous.off?.()
      this.filters.delete(contribution.id)
    }
    const off = contribution.subscribe?.(() => { this.notify() })
    this.filters.set(contribution.id, { contribution, ...(off === undefined ? {} : { off }) })
    this.publish()
    let active = true
    return () => {
      if (!active) return
      active = false
      const record = this.filters.get(contribution.id)
      if (record === undefined) return
      record.off?.()
      this.filters.delete(contribution.id)
      this.publish()
    }
  }

  /** Available contributions, in registration order. */
  list(): readonly SessionFilterContribution[] {
    return this.snapshot.filter(contribution => contribution.available())
  }

  /** Every registered contribution, including unavailable ones (menu hidden). */
  getSnapshot = (): readonly SessionFilterContribution[] => this.snapshot

  /** Subscribe to registry revisions (registration, disposal, plugin changes). */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * The combined predicate for every available active contribution, or
   * undefined when no filter is narrowing the list.
   */
  match(): SessionFilterMatch | undefined {
    const active = this.list().filter(contribution => contribution.active())
    if (active.length === 0) return undefined
    return session => active.every(contribution => contribution.matches(session))
  }

  /** Toggle one contribution from the menu, then republish. */
  toggle(id: string): void {
    const record = this.filters.get(id)
    if (record === undefined) return
    record.contribution.setActive(!record.contribution.active())
    this.publish()
  }

  /** Republish after plugin-owned state changed. */
  notify = (): void => { this.publish() }

  /** Rebuild the stable snapshot and notify every bound consumer. */
  private publish(): void {
    this.snapshot = [...this.filters.values()].map(record => record.contribution)
    for (const listener of [...this.listeners]) listener()
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Optional Session visibility filters contributed by client plugins. */
    sessionFilters: SessionFilters
  }
}
