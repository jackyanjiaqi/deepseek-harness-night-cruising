/**
 * ui-workspace contracts. Two registrations and one Component Factory share
 * this package:
 *
 * - WorkspaceBrowser fills the sidebar shell's `sidebar.workspaces` hole —
 *   the whole browsing region (section header, search, grouped/flat session
 *   list, workspace dialogs). It registers this package's viewing store and
 *   consumes the shell's two-fact owner share (wide / expandSidebar).
 * - WorkspacePicker fills the conversation empty-state hole (menu + error
 *   dialog shared with the browser).
 * - The `workspace.picker` Factory renders the same picker for other
 *   plugins' surfaces (see `SlotFactoryMap` below).
 *
 * Each of the three declares a **directory-flow hole** (`single` kind): the
 * slot a composed picker package's client half fills with its
 * picking interaction — a renderless native-chooser driver or an in-app
 * browsing dialog. ui-workspace owns the trigger (the "Add workspace…"
 * entry, present only while the hole is occupied) and the adoption
 * semantics (`createWorkspace({ path })`, the retryable error dialog,
 * Choose again); the occupant owns everything between `open` and the picked path,
 * including creating a new directory to hand back. That occupant-owned
 * creation is why adding a workspace has a single route: an unoccupied hole
 * leaves the surface with no add affordance at all.
 * Three holes exist because the menu surfaces are independent declarations
 * and a hole has exactly one declaring entry or Factory — they carry the
 * same owner contract and the same occupant.
 *
 * WorkspaceBrowser declares the Session hover-button list. Its built-in
 * pin and archive entries share callbacks with the structured ctx.contextMenus
 * contributions. The Session menu adapter owns the legacy
 * `sidebar.workspaces.session.menu.item` Slot for external React entries;
 * they receive the captured row identity and render together before Archive.
 *
 * The browser entry additionally declares `list` seats per Session row
 * (`sidebar.session.row.leading`, `sidebar.session.row.trailing`, and
 * `sidebar.session.row.hover`) for ambient row decorations. They receive only
 * the row's Session identity; a Session binding would activate and retain
 * every listed Session.
 *
 * It also declares `sidebar.workspaces.pluginDirectoryFlow`: the fourth
 * directory-flow hole, where requests plugins raise on their own surfaces
 * (`ctx.uiWorkspace.requestDirectoryPick`) run through the same mounted
 * occupant, so a plugin outside the Workspace add flow reaches the browse
 * dialog on a browse deployment and the native chooser on a native one.
 */
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {
  FactoryComponentPropsOf, HostObservable, InjectFace, PropsHooks, PropsLocale, PropsRenderFactories, PropsRenderSlots,
  PropsRuntime, PropsStore, SlotHookFactory,
} from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pull the owner SlotMap merges into programs that resolve the
// runtime shares below.
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { EmptyWorkspaceOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SessionSearchResultItem } from '@deepseek-ai/dsh-api-session-controller/client'
import type { RemoteHostFacts } from '@deepseek-ai/dsh-api-remotes/client'
import type { SessionActivity, WorkspaceId, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ShortcutCatalogEntry } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { WorkspaceShortcutState } from '../shortcuts.ts'
import type { SessionFilterContribution } from '../session-filters.ts'
import type { FileOpenerContribution } from '../file-openers.ts'
import type { DirectoryPickRequest, StartSessionOptions } from '../navigation.ts'
import type {} from './toast.ts'
import type { createWorkspaceViewStore } from '../stores.ts'

declare module '@deepseek-ai/dsh-client-ui-context-menu/client' {
  interface ContextMenuTargetMap {
    /** Registered Workspace header; path and title belong to the clicked row. */
    workspace: { readonly workspaceId: WorkspaceId; readonly path: string; readonly displayTitle: string }
    /**
     * Night Cruising directory-tree row. A row that is also a Workspace keeps the
     * `workspace` target so the official Workspace actions stay available.
     */
    workingDirectory: {
      readonly path: string
      readonly displayTitle: string
      /** How the row earns its rules: registered, treated-like-one, or a plain path level. */
      readonly kind: 'real' | 'virtual' | 'child-only'
      /** Nearest registered working directory at or above this path, if any. */
      readonly root: string | undefined
      /** Whether a registered working directory sits above `root`. */
      readonly hasHigherRoot: boolean
      /**
       * The collapsed chain this row stands for, when it spans more than one
       * level. The menu lists these levels so the operator can retarget the row
       * at any of them; absent for an ordinary single-level row.
       */
      readonly chain?: readonly { readonly path: string; readonly name: string }[]
    }
    /** NC: a file row in the sidebar directory tree; carries no session identity, unlike `file`. */
    ncDirectoryFile: {
      readonly path: string
      readonly name: string
      /** Nearest registered working directory at or above the file, per the block/pierce rules. */
      readonly workingRoot: string | undefined
    }
  }
}

/** Owner share of one contributed filter glyph. */
export interface FilterIconOwnerProps {
  /** The contribution's `iconKey`; the registrant maps it to its own glyph. */
  readonly key: string
}

/** One request for the existing Workspace rename or delete dialog. */
export type WorkspaceActionRequest = {
  readonly action: 'rename' | 'delete'
  readonly workspaceId: WorkspaceId
  readonly displayTitle: string
  readonly storedTitle: string
}

/**
 * One Night Cruising directory-tree operation awaiting its dialog. `root` is
 * the nearest registered working directory the bridge validates against;
 * `path` is the row the user acted on.
 */
export type DirectoryActionRequest = {
  /**
   * `mkdir` creates one subdirectory; `mkdir-session` creates it and starts a
   * Session inside it; `remove` deletes it after the bridge's challenge.
   */
  readonly action: 'mkdir' | 'mkdir-session' | 'remove'
  readonly path: string
  readonly root: string
  readonly displayTitle: string
}

/**
 * Owner share of the directory-flow holes: the complete conversation between
 * the trigger surface and the picking interaction. The occupant reads `open`
 * to run/render its interaction and reports exactly one outcome per open.
 */
export interface DirectoryFlowOwnerProps {
  /** True while a picking interaction is requested; flipping back to false withdraws the request. */
  open: boolean
  /** True while the owner adopts a picked path (`createWorkspace` in flight); occupants disable their commit affordances. */
  busy: boolean
  /** The operator picked a directory (absolute host path); the owner adopts it. */
  onPicked: (path: string) => void
  /** The operator dismissed the interaction; the owner just closes the flow. */
  onCancel: () => void
  /** The interaction itself failed (chooser missing, listing denied); the owner shows its error surface. */
  onError: (message: string) => void
}

/** Owner share of one Session row action occurrence: the row the action belongs to. */
export interface SessionRowOwnerProps {
  /** Session the row shows. */
  sessionId: SessionId
  /** Row display title: persisted title, or empty when the Session has none. */
  displayTitle: string
}

/**
 * Drag data type a Session row sets to its Session id. The drag allows `copy`, and `move` while the row can be reordered;
 * a drop target outside the list that accepts the Session sets `dropEffect` to `copy`, which discards the pending reorder.
 */
export type SessionDragType = 'application/x-dsh-session'

/** The row menu's open state as its owner holds it: the `useState` pair. */
export type MenuOpenState = readonly [open: boolean, setOpen: (open: boolean) => void]

/**
 * Hook every row-menu entry receives. Rows only render while the menu is
 * open, so an entry reads it for the setter: `setOpen(false)` dismisses the
 * menu the entry sits in — the same state the owner's `onClose` sets.
 */
export type UseMenuOpenState = () => MenuOpenState

/**
 * Bind the row's render occurrence into the entries' `useMenuOpenState` hook:
 * the owner supplies its open-state pair as the occurrence's `hookContext`,
 * and the hook hands that pair back.
 * @param _standard - framework standard props (unused).
 * @param state - the menu's open-state pair from the render occurrence.
 * @returns the hook the entry calls.
 */
export const menuOpenStateFactory: SlotHookFactory<'sidebar.workspaces.session.menu.item', UseMenuOpenState> =
  (_standard, state) => () => state

/**
 * Owner share of the two Session-row schedule seats. Both receive only the
 * row's Session identity: the occupant reads that Session's own scheduled
 * tasks, and reading them activates nothing.
 */
export interface SessionRowScheduleOwnerProps {
  /** Session this row shows; the occupant addresses its own data by this id. */
  readonly sessionId: SessionId
}

/** Owner share of the trailing icon list; rendering does not bind the Session. */
export interface SessionRowTrailingOwnerProps {
  /** Session this row shows. */
  readonly sessionId: SessionId
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** Directory-flow hole under the conversation empty-state picker (declared by the WorkspacePicker entry). */
    'conversation.hero.workspace.directoryFlow': { kind: 'single'; scope: 'root'; owner: DirectoryFlowOwnerProps }
    /** Directory-flow hole under the sidebar browsing region (declared by the WorkspaceBrowser entry). */
    'sidebar.workspaces.directoryFlow': { kind: 'single'; scope: 'root'; owner: DirectoryFlowOwnerProps }
    /**
     * Leading glyph for a contributed Session filter row in the view-options
     * menu. The plugin registers one keyed icon; the browser renders it by the
     * contribution's `iconKey`, so filter data stays free of React nodes.
     */
    'sidebar.workspaces.filterIcon': { kind: 'keyed'; scope: 'root'; inline: true; owner: FilterIconOwnerProps }
    /**
     * Directory-flow hole under every `workspace.picker` Factory occurrence
     * (declared by the Factory definition). A directory-picker package
     * registers the same occupant here as in the other two directory-flow
     * holes; while this hole is empty, Factory occurrences offer no
     * "Add workspace…" entry.
     */
    'workspace.picker.directoryFlow': { kind: 'single'; scope: 'root'; owner: DirectoryFlowOwnerProps }
    /**
     * Directory-flow hole under the sidebar browsing region for requests a
     * plugin raises on its own surface (`ctx.uiWorkspace.requestDirectoryPick`):
     * the same mounted occupant runs between the request's `open` and its one
     * outcome, so a plugin needing a directory outside the Workspace add flow
     * drives the mounted interaction — the in-app browsing dialog on a
     * browse deployment, the native chooser on a native one — instead of the
     * native-only `pickDirectory`. Declared by the WorkspaceBrowser entry.
     * The occupant's owner share carries the requester's `onPicked`/`onCancel`
     * callbacks; an occupant that fails reports through `onError` when it can,
     * and otherwise the requester settles the request itself (the browse
     * dialog keeps its own alert surface and never drives `onError`).
     */
    'sidebar.workspaces.pluginDirectoryFlow': { kind: 'single'; scope: 'root'; owner: DirectoryFlowOwnerProps }
    /**
     * Leading decoration of one Session row, in the 16px cell before the title
     * that the row's own state dot otherwise occupies. A higher-priority state
     * (a pending interaction, a new message, live activity) replaces the seat
     * with that dot for the same row, so an occupant here never renders beside
     * a status dot and is mounted only by a row whose primary state is idle.
     * An archived row keeps that cell blank — neither its status dot nor this
     * seat renders there, and its live status appears on the hover card only.
     */
    'sidebar.session.row.leading': { kind: 'list'; scope: 'root'; inline: true; owner: SessionRowScheduleOwnerProps }
    /**
     * Non-interactive icons after the row's time label, before its pin marker,
     * in ascending `order`. On hover-capable devices, hidden while the row is
     * hovered, has keyboard focus on itself or its actions, or has an open menu.
     * Hoverless devices keep the icons beside the menu trigger. Blank Sessions
     * omit the slot. Occupants address their own data by Session id; they must not
     * bind or retain the Session.
     */
    'sidebar.session.row.trailing': { kind: 'list'; scope: 'root'; inline: true; owner: SessionRowTrailingOwnerProps }
    /**
     * Section of the Session row's hover card between its relative time and
     * its trailing status line. Mounted only while that card is open.
     */
    'sidebar.session.row.hover': { kind: 'list'; scope: 'root'; owner: SessionRowScheduleOwnerProps }
    /**
     * Legacy external Session menu rows, in ascending `order`, rendered
     * together before the built-in Archive action. Built-in actions use
     * ctx.contextMenus; Slot priority cannot replace them. Each entry renders a
     * `role="menuitem"` button, owns its visibility and localized label,
     * and dismisses through `useMenuOpenState`. The shared menu supplies
     * keyboard navigation and focus return.
     * @example
     * return {
     *   inject: ['slots'],
     *   apply(ctx) {
     *     const copyLabel = 'Copy session title' // Localize in the contributing package.
     *     ctx.slots.inject('sidebar.workspaces.session.menu.item', () => ctx.slots.register(
     *       { name: 'sidebar.workspaces.session.menu.item', id: 'copy-session-title', order: 500 },
     *       ({ displayTitle, useMenuOpenState }) => {
     *         const [, setMenuOpen] = useMenuOpenState()
     *         return React.createElement(
     *           'button',
     *           {
     *             type: 'button', role: 'menuitem',
     *             onClick: () => { setMenuOpen(false); void navigator.clipboard.writeText(displayTitle) },
     *           },
     *           copyLabel,
     *         )
     *       },
     *     ))
     *   },
     * }
     */
    'sidebar.workspaces.session.menu.item': {
      kind: 'list'
      scope: 'root'
      owner: SessionRowOwnerProps
      hookContext: MenuOpenState
      inject: { hooks: {
        menuOpenState: SlotHookFactory<'sidebar.workspaces.session.menu.item', UseMenuOpenState>
        shortcuts: HostObservable<readonly ShortcutCatalogEntry[]>
      } }
    }
    /**
     * The hover buttons at the end of one Session row, in ascending `order`,
     * after the "..." menu trigger. ui-workspace registers `archive` (100) and
     * `pin` (200) here. An entry renders one icon button (or nothing, when its
     * action does not apply to the row) and owns the action it performs. Clicks
     * inside the strip stay in the strip, so the button needs no propagation
     * handling to keep the row from opening. Hoverless devices hide this slot;
     * contribute the action to the menu list as well for touch access.
     */
    'sidebar.workspaces.session.row.action': { kind: 'list'; scope: 'root'; owner: SessionRowOwnerProps }
  }

  interface SlotFactoryMap {
    /**
     * The blank-session hero's Workspace picker for another plugin's surface:
     * a menu of the existing Workspaces plus "Add workspace…", which runs the
     * `workspace.picker.directoryFlow` occupant, creates a Workspace from the
     * picked path, and reports it through `onPick`. The caller owns the anchor
     * control, its open state, and what a pick means.
     */
    'workspace.picker': {
      scope: 'root'
      props: WorkspacePickerInput
      inject: WorkspacePickerInjected
      locale: 'workspace'
      children: { 'workspace.picker.directoryFlow': { kind: 'single'; scope: 'root' } }
    }
  }
}

/** The directory-flow holes; a flow package's client half registers its one component into each (the three add-flow surfaces and the plugin-request hole). */
export type DirectoryFlowSlotName =
  | 'conversation.hero.workspace.directoryFlow'
  | 'sidebar.workspaces.directoryFlow'
  | 'workspace.picker.directoryFlow'
  | 'sidebar.workspaces.pluginDirectoryFlow'

/**
 * Directory-picking share every trigger surface consumes. Occupancy rides the
 * inject face's reserved `hooks` compartment: the renderer binds the source
 * into the `useDirectoryFlow` selector hook, so an empty hole hides the
 * "Add workspace…" entry reactively and the surface withdraws an open
 * flow whose occupant unloaded mid-interaction (nobody is left to cancel).
 */
export type DirectoryPickingInjected = {
  hooks: {
    /** True while this surface's directory-flow hole is occupied. */
    directoryFlow: HostObservable<boolean>
  }
}

/**
 * The plugin-raised request conversation as the mounted interaction reads it:
 * the request's `open` is the owner share's `open`, and its outcomes are the
 * owner share's callbacks. A surface that renders the plugin hole builds this
 * owner share from the request it holds.
 * @param request - the request a plugin raised, or null when none is pending.
 * @returns the owner share for the plugin directory-flow hole.
 */
export function pluginDirectoryFlowOwner(request: DirectoryPickRequest | null): DirectoryFlowOwnerProps {
  const settled = request !== null && request.open
  return {
    open: settled,
    // A plugin request adopts its own picked path; nothing is in flight here.
    busy: false,
    onPicked: (path) => request?.onPicked(path),
    onCancel: () => request?.onCancel(),
    onError: (message) => request?.onError(message),
  }
}

/** Component-side view of the picking share: the bound occupancy selector hook. */
export type DirectoryPickingHooks = PropsHooks<DirectoryPickingInjected['hooks']>

/**
 * Browser-private injected share (arrives via the register inject factory).
 * Data reads use the global framework hooks; these are the Host actions the
 * browsing region drives.
 */
export type WorkspaceBrowserInjected = {
  /** Dismiss the settled Workspace dialog. */
  settleWorkspaceAction: () => void
  /** Dismiss the settled directory dialog. */
  settleDirectoryAction: () => void
  /** Create one subdirectory through the optional filesystem bridge. */
  mkdirDirectory: (root: string, path: string, name: string) => Promise<string>
  /** Remove one directory through the optional filesystem bridge. */
  removeDirectory: (root: string, path: string, token?: string) => Promise<import('../workspace-fs.ts').WorkspaceFsRemoval>
  hooks: DirectoryPickingInjected['hooks'] & {
    workspaceActionRequest: HostObservable<WorkspaceActionRequest | null>
    /** The directory operation awaiting its dialog, or null. */
    directoryActionRequest: HostObservable<DirectoryActionRequest | null>
    /** Instance id of the element that opened the shared context menu. */
    contextMenuOpener: HostObservable<string | null>
    /** The plugin-raised directory-picking request the plugin hole renders, or null. */
    pluginDirectoryPick: HostObservable<DirectoryPickRequest | null>
    /** True while the plugin directory-flow hole is occupied (a mounted interaction can run the request). */
    pluginDirectoryFlow: HostObservable<boolean>
    /**
     * Fixed Host facts, reached through a hook rather than injected as values:
     * the renderer memoizes an entry's inject result for the registration's
     * lifetime, so facts read there would freeze at whatever the first render
     * saw. Select the field the surface needs (`info => info.home`).
     */
    hostInfo: HostObservable<RemoteHostFacts>
    workspaceShortcuts: HostObservable<WorkspaceShortcutState>
    shortcuts: HostObservable<readonly ShortcutCatalogEntry[]>
    /** Optional Session filters contributed by client plugins. */
    sessionFilters: HostObservable<readonly SessionFilterContribution[]>
    /** Optional file-open behaviours contributed by client plugins. */
    fileOpeners: HostObservable<readonly FileOpenerContribution[]>
    /** The notice on display, or none; the browsing region raises notices through `notify`. */
    toast: HostObservable<RowToastState | null>
    /** The remembered quick action id, or none; directory rows render it as a tail icon. */
    quickAction: HostObservable<string | null>
  }
  /** Toggle one contributed Session filter from the view-options menu. */
  toggleSessionFilter: (id: string) => void
  /** Open the browser search and focus its input. */
  requestSearch: () => void
  /** Request the existing directory picker. */
  requestAddWorkspace: () => void
  /** Consume the directory-picker opening request. */
  closeAddWorkspace: () => void
  /** Publish directory interaction occupancy for command availability. */
  setDirectoryBusy: (busy: boolean) => void
  /** Raise one transient notice through the shared overlay toast. */
  notify: (toast: RowToast) => void
  /** Open the dialog for one directory operation (the tail quick action's path). */
  requestDirectoryAction: (action: 'mkdir' | 'remove', path: string, root: string, displayTitle: string) => void
  /**
   * Create a fresh Session, or preserve a reusable blank with explicit draft options.
   * Without an explicit Workspace, inherit the current Session Workspace,
   * then the recent Workspace, or clear into the New Session view.
   */
  startSession: (workspaceId?: WorkspaceId, options?: StartSessionOptions) => void
  /** Open a real Session. */
  open: (sessionId: SessionId) => void
  /**
   * Search current visible conversation messages. The Host fixes the result
   * bound; `hasMore` means the query needs narrowing.
   */
  searchSessions: (
    query: string,
    signal: AbortSignal,
  ) => Promise<{ items: readonly SessionSearchResultItem[]; hasMore: boolean }>
  /** Maximum number of merged rows rendered for one search. */
  searchResultLimit: number
  /** Open the Session rename dialog (a row title double-click); the rename action entry raises the same request. */
  requestSessionRename: (sessionId: SessionId, currentTitle: string) => void
  /** Tell the user an archived row cannot be opened (a click on it). */
  notifyArchivedNotOpenable: () => void
  /** Rename a Host Workspace (rejects on name conflict; resolves on durability). */
  renameWorkspace: (workspaceId: WorkspaceId, title: string) => Promise<void>
  /** Delete only a Host Workspace registration; directory and Session logs remain. */
  deleteWorkspace: (workspaceId: WorkspaceId) => Promise<void>
  /**
   * Reorder a Workspace in the durable registry display order.
   * Omitted anchor appends to the end.
   */
  insertWorkspaceBefore: (workspaceId: WorkspaceId, beforeWorkspaceId?: WorkspaceId) => Promise<void>
  /** Remove a Session from the registry-global archived set (the search results' restore button). */
  unarchiveSession: (sessionId: SessionId) => Promise<void>
  /** Adopt a picked host directory as a real Workspace before targeting a Session. */
  createWorkspace: (input: { path: string }) => Promise<WorkspaceView>
}

/** The browser's declared viewing store handle, shared with the row actions that write view state. */
export type WorkspaceViewStoreHandle = ReturnType<typeof createWorkspaceViewStore>

/** Props of one legacy row-menu entry: owner share + locale seat + the entry's own injected share. */
export type SessionMenuItemProps<Injected extends object = object> =
  PropsRuntime<'sidebar.workspaces.session.menu.item'>
  & PropsLocale<'workspace'>
  & InjectFace<Injected>

/** Props of one shipped row hover button: owner share + locale seat + the entry's own injected share. */
export type SessionRowActionProps<Injected extends object = object> =
  PropsRuntime<'sidebar.workspaces.session.row.action'>
  & PropsLocale<'workspace'>
  & InjectFace<Injected>

/** One transient Workspace notice rendered by the overlay toast entry. */
export type RowToast =
  | { kind: 'archived'; sessionId: SessionId; message?: string; tone?: 'success' | 'warning' }
  | { kind: 'stoppedAndArchived'; sessionId: SessionId; message?: string; tone?: 'success' | 'warning' }
  /** A Workspace's Sessions were archived together; `count` is how many this action archived. */
  | { kind: 'workspaceSessionsArchived'; count: number }
  /** Archiving a Workspace's Sessions was refused because `count` of them still run work. */
  | { kind: 'workspaceSessionsActive'; count: number }
  /** Archiving a Workspace's Sessions failed for any other reason. */
  | { kind: 'workspaceSessionsArchiveFailed' }
  | { kind: 'readingFailed' }
  | { kind: 'sessionIdCopied' }
  | { kind: 'sessionIdCopyFailed' }
  | { kind: 'pinFailed' }
  | { kind: 'unpinFailed' }
  | { kind: 'archivedNotOpenable' }
  | { kind: 'defaultWorkspaceFailed' }
  | { kind: 'forkRequiresOpen'; sessionId: SessionId }
  | { kind: 'shortcutForkFailed'; reason: 'unavailable' | 'failed' }
  /**
   * An explicit New Session request that failed. `message` is untranslated:
   * a Host refusal as `code: message` — the stable code stays in the copy so
   * a report can be searched by it — and any other failure's own message.
   */
  | { kind: 'createFailed'; message: string }
  /**
   * A working directory was registered from the sidebar header. `converted`
   * means the picked path already carried a Workspace, so the registration
   * layered the directory attribute onto that Workspace instead of adding a
   * separate row.
   */
  | { kind: 'workingDirectoryAdded'; path: string; converted: boolean }

/** The notice on display; `seq` keys remounts so a repeated notice restarts its hold. */
export type RowToastState = RowToast & { seq: number }

/**
 * Pin action share (menu row and hover button). The callbacks carry the whole
 * behavior: the Host call, fronting the Session in its saved orders after a
 * pin, and the failure notice. The hooks are the registry-global sets as
 * Sets, so a row reads its own membership with one lookup.
 */
export interface PinSessionInjected {
  hooks: {
    /** Pinned Session ids. */
    pinned: HostObservable<ReadonlySet<SessionId>>
    /** Archived Session ids (pin does not apply to an archived row). */
    archived: HostObservable<ReadonlySet<SessionId>>
  }
  /** Pin a Session; on success it leads its accounts' saved orders, on failure the notice says so. */
  pinSession: (sessionId: SessionId) => void
  /** Unpin a Session; saved positions stay as they are. */
  unpinSession: (sessionId: SessionId) => void
}

/**
 * Archive action share (menu row and hover button). The callbacks carry the
 * whole behavior: the Host call, the notice a success raises, the
 * stop-and-archive confirmation a Host refusal for running work raises, and
 * the diagnostics for any other rejection.
 */
export interface ArchiveSessionInjected {
  hooks: {
    /** Archived Session ids. */
    archived: HostObservable<ReadonlySet<SessionId>>
  }
  /**
   * Archive a Session into the registry-global set: the row keeps its
   * account position and shows per the archived filter; archiving the
   * current session clears the selection into the New Session view state.
   * A Session with running work is not archived by this call: the Host's
   * refusal opens the stop-and-archive confirmation instead.
   */
  archiveSession: (sessionId: SessionId) => void
  /** Remove a Session from the registry-global archived set. */
  unarchiveSession: (sessionId: SessionId) => void
}

/**
 * A stop-and-archive confirmation the archive action asked for: the Host
 * refused the plain archive because this work still runs.
 */
export interface SessionArchiveConfirmRequest {
  /** Session to stop and archive. */
  sessionId: SessionId
  /** The row's display title, named in the dialog. */
  displayTitle: string
  /** What the Host reported running, in family order. */
  activity: readonly SessionActivity[]
}

/**
 * Stop-and-archive dialog share: the pending confirmation, its settlement,
 * and the archive hop that asks the Host to stop the work first.
 */
export interface SessionArchiveConfirmInjected {
  hooks: {
    /** The confirmation asked for, until the dialog consumes or cancels it. */
    archiveRequest: HostObservable<SessionArchiveConfirmRequest | null>
  }
  /** Consume or cancel the pending confirmation. */
  settleSessionArchive: () => void
  /**
   * Archive a Session after the Host stops its running work; resolves once
   * the archive set is durable (the stops settle in the background) and
   * raises the stopped-and-archived notice.
   */
  stopAndArchiveSession: (sessionId: SessionId) => Promise<void>
}

/** Fork action share. */
export interface ForkSessionInjected {
  /** Fork a Session at its last completed turn; the child arrives through the Host list. */
  forkSession: (sessionId: SessionId) => void
}

/** Rename action share: the row only raises the request; the dialog entry answers it. */
export interface RenameSessionInjected {
  /** Ask for the rename dialog, seeded with the row's current title. */
  requestSessionRename: (sessionId: SessionId, currentTitle: string) => void
}

/** Session ID action share; copying does not open the Session. */
export interface SessionIdInjected {
  /** Copy the complete id and report acceptance or failure through the global toast. */
  copySessionId: (sessionId: SessionId) => Promise<void>
}

/** A Session rename the rename action asked for; the dialog entry opens on it. */
export interface SessionRenameTarget {
  /** Session to rename. */
  sessionId: SessionId
  /** Title the dialog seeds its draft from. */
  currentTitle: string
}

/** Rename dialog share: the pending request, its settlement, and the rename hop the dialog confirms with. */
export interface SessionRenameDialogInjected {
  hooks: {
    /** The rename asked for, until the dialog consumes or cancels it. */
    renameRequest: HostObservable<SessionRenameTarget | null>
  }
  /** Consume or cancel the pending request. */
  settleSessionRename: () => void
  /** Rename a Session (explicit user title; resolves on host acceptance). */
  renameSession: (sessionId: SessionId, title: string) => Promise<void>
}

/** Existing overlay share: the current notice and its dismissal. */
export interface RowToastInjected {
  hooks: {
    /** The notice on display, or none. */
    toast: HostObservable<RowToastState | null>
  }
  /** Take the notice down. */
  dismissToast: () => void
}

/** Business callbacks injected into their keyed Toast presentations. */
export interface RowToastActions {
  /** Undo an archive from its notice. */
  undoArchive: (sessionId: SessionId) => void
  /** Switch the archived filter to "show" so the archived row is back in view. */
  showArchived: () => void
  /** Open the fork source without retrying the fork. */
  openForkSource: (sessionId: SessionId) => void
}

/** Props of the rename dialog entry in `shell.overlay`. */
export type SessionRenameDialogProps =
  PropsRuntime<'shell.overlay'>
  & PropsLocale<'workspace'>
  & Omit<SessionRenameDialogInjected, 'hooks'>
  & PropsHooks<SessionRenameDialogInjected['hooks']>

/** Props of the stop-and-archive dialog entry in `shell.overlay`. */
export type SessionArchiveConfirmProps =
  PropsRuntime<'shell.overlay'>
  & PropsLocale<'workspace'>
  & Omit<SessionArchiveConfirmInjected, 'hooks'>
  & PropsHooks<SessionArchiveConfirmInjected['hooks']>

/** Props of the existing overlay's keyed notice dispatcher. */
export type RowToastProps =
  PropsRuntime<'shell.overlay'>
  & PropsRenderSlots<'workspace.toast'>
  & Pick<RowToastInjected, 'dismissToast'>
  & PropsHooks<RowToastInjected['hooks']>

/** Full browser props: shell owner share + viewing store + injected actions + the locale seat. */
export type WorkspaceBrowserProps =
  PropsRuntime<'sidebar.workspaces'>
  & PropsRenderFactories
  & PropsRenderSlots<
    | 'sidebar.workspaces.directoryFlow'
    | 'sidebar.workspaces.pluginDirectoryFlow'
    | 'sidebar.workspaces.filterIcon'
    | 'sidebar.workspaces.session.row.action'
    | 'sidebar.session.row.trailing'
    | 'sidebar.session.row.leading'
    | 'sidebar.session.row.hover'
  >
  & PropsStore<WorkspaceViewStoreHandle>
  & Omit<WorkspaceBrowserInjected, 'hooks'>
  & PropsHooks<WorkspaceBrowserInjected['hooks']>
  & PropsLocale<'workspace'>

/**
 * Picker-private injected share. Pick semantics remain in the owner's onPick
 * callback; this callback creates only the real Host Workspace. A type alias
 * supplies the implicit index signature required by the registry.
 */
export type WorkspacePickerInjected = DirectoryPickingInjected & {
  /** Adopt a picked host directory as a real Workspace before targeting a Session. */
  createWorkspace: (input: { path: string }) => Promise<WorkspaceView>
}

/**
 * Full picker props: the owner share plus the creation callback and the
 * locale seat. The two picker holes (blank-session hero / New-Session view)
 * share one owner currency, so one composed type serves both registrations.
 */
export type WorkspacePickerProps =
  PropsRuntime<'conversation.hero.workspace'>
  & PropsRenderSlots<'conversation.hero.workspace.directoryFlow'>
  & Omit<WorkspacePickerInjected, 'hooks'>
  & PropsHooks<WorkspacePickerInjected['hooks']>
  & PropsLocale<'workspace'>

/**
 * Caller input of one `workspace.picker` occurrence: the hero picker's owner
 * props, so both surfaces take the same values. `open` is caller-held menu
 * visibility; the menu portals to the document body and positions against
 * `anchorRef`, and stays hidden without an anchor element. `selectedId`
 * marks one row. `onPick` receives an existing Workspace the user chose or
 * the Workspace created from a picked directory; the caller closes the menu
 * there. `onClose` fires on outside press, Escape, and before the directory
 * flow opens. Once the list is ready with no Workspaces, an open request
 * raises the directory flow directly and calls `onClose`.
 */
export type WorkspacePickerInput = EmptyWorkspaceOwnerProps

/** Complete props of the `workspace.picker` Factory definition. */
export type WorkspacePickerFactoryProps = FactoryComponentPropsOf<'workspace.picker'>
