/**
 * Bridge to the `dsh-nc-workspace-fs` plugin routes.
 *
 * The sidebar directory tree needs directory listing with files, subdirectory
 * creation, and subdirectory removal. DSH exposes none of those to the browser,
 * so the Night Cruising plugin `dsh-nc-workspace-fs` serves them on same-origin
 * loopback routes. This module is the only place in `ui-workspace` that knows
 * the plugin's URL prefix; when the plugin is absent every call reports
 * unavailable and the menu hides the actions instead of failing.
 */

/** One directory entry as the bridge reports it. */
export interface WorkspaceFsEntry {
  readonly name: string
  readonly path: string
  readonly type: 'file' | 'directory' | 'other'
  readonly size?: number
}

/** Outcome of one removal attempt. */
export type WorkspaceFsRemoval =
  | { readonly removed: string }
  | { readonly needsConfirm: true; readonly entryCount: number; readonly token: string; readonly expiresIn: number }

/** URL prefix the plugin registers; keep in sync with its `src/routes.js`. */
export const WORKSPACE_FS_BASE = '/nc-ws-fs'

/** A call that could not reach the plugin. */
export class WorkspaceFsUnavailable extends Error {
  constructor() {
    super('dsh-nc-workspace-fs is not installed')
    this.name = 'WorkspaceFsUnavailable'
  }
}

/** Read one JSON response and unwrap the plugin's `{ ok, ... }` envelope. */
async function unwrap(response: Response): Promise<Record<string, unknown>> {
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>
  if (!response.ok || payload.ok === false) {
    const error = new Error(typeof payload.error === 'string' ? payload.error : `HTTP ${response.status}`)
    error.name = typeof payload.code === 'string' ? payload.code : 'WorkspaceFsError'
    throw error
  }
  return payload
}

async function request(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  const response = await fetch(`${WORKSPACE_FS_BASE}${path}`, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...init,
    headers: {
      accept: 'application/json',
      ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(init.headers as Record<string, string> | undefined),
    },
  })
  return unwrap(response)
}

/** The bridge surface the directory menus and tree consume. */
export interface WorkspaceFsBridge {
  /** Whether the plugin answered a health probe; re-probed after a failure. */
  readonly available: () => boolean
  /**
   * Run (or reuse) the health probe.
   * @returns whether the plugin answered; callers that must decide about
   *   rendering name the missing dependency instead of guessing.
   */
  readonly probe: () => Promise<boolean>
  readonly list: (root: string, path: string) => Promise<readonly WorkspaceFsEntry[]>
  readonly mkdir: (root: string, path: string, name: string) => Promise<string>
  readonly remove: (root: string, path: string, token?: string) => Promise<WorkspaceFsRemoval>
}

/**
 * Create the bridge. The health probe is lazy and cached; a failed call marks
 * the plugin unavailable so the next menu open hides its actions.
 * @returns the bridge surface.
 */
export function createWorkspaceFsBridge(): WorkspaceFsBridge {
  let probed = false
  let present = false
  const probe = async (): Promise<boolean> => {
    if (probed) return present
    probed = true
    try {
      await request('/api/health')
      present = true
    } catch {
      present = false
    }
    return present
  }
  const guard = async (): Promise<void> => {
    if (!(await probe())) throw new WorkspaceFsUnavailable()
  }
  return {
    available: () => present,
    probe,
    list: async (root, path) => {
      await guard()
      const query = new URLSearchParams({ root, path })
      const payload = await request(`/api/list?${query.toString()}`)
      return (payload.entries ?? []) as readonly WorkspaceFsEntry[]
    },
    mkdir: async (root, path, name) => {
      await guard()
      const payload = await request('/api/mkdir', { method: 'POST', body: JSON.stringify({ root, path, name }) })
      return String(payload.path ?? '')
    },
    remove: async (root, path, token) => {
      await guard()
      const payload = await request('/api/remove', {
        method: 'POST',
        body: JSON.stringify(token === undefined ? { root, path } : { root, path, confirm: true, token }),
      })
      if (payload.needsConfirm === true) {
        return {
          needsConfirm: true,
          entryCount: Number(payload.entryCount ?? 0),
          token: String(payload.token ?? ''),
          expiresIn: Number(payload.expiresIn ?? 0),
        }
      }
      return { removed: String(payload.removed ?? path) }
    },
  }
}
