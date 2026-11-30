# dsh-account-mesh

[English](README.md) | [中文](README.zh.md)

Read-only mesh between DSH instances signed in to the **same DeepSeek account**, over an authenticated WebRTC data channel on the LAN (physical LAN + Tailscale tailnet).

- Discovery: UDP multicast/broadcast, plus unicast probing of tailnet peers (`tailscale status --json`) because multicast does not cross Tailscale.
- Handshake: p2play-js style room / deterministic initiator / signed `offer`/`answer`/`ice` fragments over the same UDP socket.
- Authentication: Ed25519 nonce challenge on the data channel, bound to a local trust table.
- Trust: first contact is never trusted automatically. With `autoTrustSameAccount` enabled, a same-account peer queues a blocking dialog (Trust or Refuse); otherwise pair it explicitly. Revocation is durable (`revoked` in `peers.json`) and only an explicit pair clears it, so announce/heartbeat traffic can never re-trust a device the user refused.
- Device enrollment (`src/ticket.js`, `src/enroll.js`): the owner shows a single-use pairing code; a phone posts it with its Ed25519 device key and receives a signed **device delegation ticket** (30-day `exp`, bound to that device id and key, account tag only — no account id, no token). A peer presenting a valid ticket is trusted with `via: 'ticket'` without the dialog; the `hello` signature is still required. Tickets live in `tickets.json` (0600); revoking a device drops its tickets, and an expired ticket stops counting until the phone re-enrolls. Owner Remote clients may skip the code via `POST /account-mesh/api/enroll/direct`.
- Visibility: the panel shows each peer's connectivity **rate** (difference of the cumulative `transfer` counters between two `/api/state` polls, 2.5 s cadence, protocol unchanged), the authenticated `rttMs`, and a structured `phone` / `desktop` badge from the additive announce field `dt`.
- Data plane: read-only whitelist — sessions list/read, workspaces list, file list/stat/read. No write, prompt, shell or arbitrary-command path exists.
- Trust requests: `mesh_peer_pair` answers a pending request; `mesh_peer_forget` revokes durably and sends a signed `revoke` notice so a same-version peer revokes this device too. The blocking dialog lives in the frame-wide `shell.overlay` slot (`id: account-mesh.trust-request`) and posts `POST /account-mesh/api/trust-request` with `{deviceId, decision: "trust" | "refuse"}`.
- Transfer: JSONL by default in standard DSH; Night Cruising may enable the optional JLC codec after a restart. **The JLC/JSONL switch only selects the dsh-local/internal (dsh↔dsh) transfer and display path; peer transfers (phone, remote workspace) are always JLC and are not affected by the switch** (rc.21: Night Cruising loads the native peer handle even when the persisted intent is `off`). **Compression is never edition-gated** (rc.25): any Host with `dsh-account-mesh` installed and a JLC artifact for its platform loads the peer handle, so a standard DSH can still serve JLC archives and pull them with `mesh_session_fetch`; only the local display switch stays Night-Cruising-only. The setting page and site-owned download/featured links live in the `transfer` state.

Full capability notes and limitations: [docs/DETAIL.md](docs/DETAIL.md).

## Agent tools

`mesh_status`, `mesh_peers`, `mesh_session_list`, `mesh_session_read`, `mesh_session_summary`, `mesh_session_fetch`, `mesh_workspace_list`, `mesh_file_read`, `mesh_peer_pair`, `mesh_peer_forget`.

``mesh_session_fetch` pulls a whole session through the JLC binary block channel into local memory and returns its projected transcript. Night Cruising's peer path (`sessions/export/prepare` + blocks) is always JLC; a hosted-vault container is deposited whenever `hostedVault` is available, regardless of the local codec intent. The JLC archive may be cached in the encrypted, process-lifetime **vault** (`vault/*.ncv`, AES-256-GCM, 0600); it is not a user-visible file store and is cleared when DSH exits.

A cross-restart **hosted vault** is designed but not implemented yet: the ciphertext stays on this machine while the opening key remains derived and released by the remote peer, one generation per open. See [docs/托管保险柜与本地缓存.md](docs/托管保险柜与本地缓存.md).

`mesh_session_summary` pages through a whole remote session and returns its transcript as plain text, so the agent can summarise a remote conversation in one call.

## MCP endpoint (optional)

Set `mcpPort` in the plugin config to expose the same read-only operations to external MCP clients over the MCP streamable-HTTP transport:

```yaml
- id: account-mesh
  config:
    mcpPort: 47990
    mcpToken: '<random>'  # required when mcpPort is set
```

Endpoint: `http://127.0.0.1:47990/mcp` (protocol `2025-06-18`). Tools: `mesh_status`, `mesh_peers`, `mesh_session_list`, `mesh_session_read`, `mesh_session_summary`, `mesh_workspace_list`, `mesh_file_read`. No write, prompt, shell or arbitrary-command tool exists.

Connect it from a DSH profile with a configuration-only bundle:

```yaml
- id: account-mesh-mcp
  name: "@deepseek-ai/dsh-mcp-client"
  config:
    serverName: account-mesh
    transport: streamable-http
    url: http://127.0.0.1:47990/mcp
```

Then `mcp__account-mesh__mesh_session_summary` reads a remote session by id and returns its full transcript for summarising.

## Panel

Settings → Account mesh: status, transfer mode (JSONL / JLC), device fingerprint, discovery addresses, Tailscale probe result, discovery channels with LAN/Tailscale probes, local test peer toggle, peer devices with trust/revoke/reconnect. In standard DSH the transfer card shows JSONL only and links to the Night Cruising download page; Night Cruising shows `本地到远端 巡航加速中` or `本地到远端 重启即出发`, a site-owned 插件精选 link, and a note that the phone transfer is always JLC regardless of the switch.

## Local development

`spike/` and `scripts/` are not shipped in the npm tarball (see `.npmignore`); run these from a repository checkout:

```sh
pnpm install                       # node-datachannel prebuilt for this platform
node spike/p0-transport.mjs        # two node-datachannel peers in one process
node spike/p0-mesh.mjs             # two Mesh instances: discovery → auth → read-only RPC
node scripts/preflight.mjs         # release gate: exports, docs, locale, native binaries
```

Design note: this bundle follows the distribution's no-timeout policy — no RPC, connection, or idle deadline; only caller cancellation, real errors and transport state end work. See [docs/DETAIL.md](docs/DETAIL.md).

## Panel rate, device type and enrollment routes (rc.18)

- Peer row: `↓ {received}/s · ↑ {sent}/s` computed from two `/api/state` snapshots; hover details add device type, trust source (`account` / `manual` / `ticket`), ticket expiry and the tagless flag.
- `POST /account-mesh/api/enroll/pairing` (owner session) → `{code, expiresAt}`; `POST /account-mesh/api/enroll {pairingCode, deviceId, publicKeyPem, name, platform}` (pairing-code auth) → `{ticket, accountTag, host, expiresAt}`; `POST /account-mesh/api/enroll/direct` (owner session) for scheme-E phones; `POST /account-mesh/api/enroll/ticket/revoke {ticketId}`; `GET /account-mesh/api/enroll` for status.
- Config: `enrollmentEnabled` (default true), `deviceTicketTtlDays` (default 30), `pairingTtlMs` (default 600000), `deviceType` (`desktop`), `requireAccountTag` (P0 debug default false; set true in the P1 release profile).
- Inbound RPC traffic is counted too (`serve()`), so a phone that calls the Host produces non-zero `peerViews[].transfer` bytes and a real rate in the panel.

## Phone sign-in link / QR card and C-2 device code (rc.20)

The settings page has a **Phone sign-in link (owner URL)** card for scheme-E owner login on the phone (paste the link on the phone **Network page → DeepSeek account**; it is not a 6-digit code): the Host hands the owner-scope Web URL (this process's launch token) to the panel so it can render a QR and a copy button; the C-2 pairing code sits beside it for enrolling the phone into the mesh afterwards.

- Host route: `GET /account-mesh/api/phone-login` (owner cookie only) → `{ok, url, origin, advertisedUrl, scheme, host, port, loopbackOnly, generatedAt, note}`. `url = connection.authenticatedUrl(advertisedUrl ?? webServer.getOrigin())`, so a configured `web-app.publicUrl` is honoured; the response is `Cache-Control: no-store` and **the URL/token is never logged**.
- `loopbackOnly: true` + a reachability warning are returned when the listener binds `127.0.0.1`/`::1` (the Desktop app currently launches with `--host 127.0.0.1 --port 0`), because a phone cannot dial that origin: bind a LAN/Tailscale address (`dsh web --host <LAN-IP>`) or front the Host with a reachable `publicUrl` and add that authority to `connection.trustedHosts`.
- QR payload is a plain URL (no JSON wrapper); the encoder is vendored into `client.js` (qrcode-generator 1.4.4, MIT) so no npm dependency is added.
- **Credential vocabulary (task-39)**: the C-2 card is titled **Device pairing code (C-2)** and says it goes to the phone **Network page → Device trust** (it is *not* the Notification-approvals pairing code); the sign-in card is the plain **owner URL**, not a 6-digit code.


## Remote workspace session tree (rc.25: child-session folding / auto-scroll / session filter / one filter dropdown / panel cache)

The panel's session tree and transcript pane gained three read-only display behaviors; the data plane adds one field, `origin`, to `sessions/list`:

- **Child-session subtrees**: subagent sessions and Agent Teams shared-task-board teammates are both subagent sessions, folded under their parent by `parentSessionId` and **collapsed by default**; only a parent row with children shows the fold toggle on hover/focus, beside the copy-id button. The toggle sits in the row's inline flow (`.am-tree-inline-actions`) and **collapses to zero width at rest** (`max-width: 0`) so it never covers the title; on hover/focus it expands to `44px`. It reuses the compact copy button's styling and glyphs (`▸`/`▾`, text glyphs, no hand-drawn SVG). Children whose cwd differs still hang under the parent; orphan children stay as plain rows.
- **Auto-scroll to bottom**: the switch is **on by default**; a newly opened session **jumps instantly** to its bottom (`scrollTop = scrollHeight`, no smooth traversal that would read as scrolling up first), and a "load more" append scrolls again so the reader stays at the new bottom.
- **Session filter**: by title / session id / peer device name plus a date bucket (all / today / last 3 days / last 7 days); dates test main sessions only, children are exempt; a main session outside the window is hidden entirely. **A hit on a child session** pulls its parent chain back and opens down to the hit, keeping the device → workspace → main session → child session hierarchy.
- **The filter row never wraps**: when it runs out of room the date buckets and the clear action move into the right-aligned "…" list (a wide pane returns them to the row at 520px and up).
- **One "Filters · N" dropdown holds three switches (all checked by default)**: hide devices-workspaces without sessions, filter mobile devices, filter offline devices. The trigger shows how many are active; an outside press or `Escape` closes it, and closing only hides the menu, so every switch keeps its checked state and accessible name in the tree.
- **No-match line rule**: unchecked never shows "No matching sessions"; it appears only when the hide-empty rule is checked and every device is hidden.
- **"Filter mobile devices"**: peers reporting `deviceType === 'phone'` leave the device list; peers with no reported type (older plugins) stay visible.
- **"Filter offline devices"**: only reachable peers stay listed; a trusted device that never connected no longer gets its own block.
- **Title alignment**: the panel title and the "Sessions" heading below it share an 18px left inset (on macOS the frame clearance adds on top).
- **Switching views keeps the panel**: tree, selection, transcript, folds, splitter width, filters, and scroll offset live in a module-level cache and repaint instantly; a cached mount skips the immediate fetch and only the background poll refreshes, so returning never round-trips the peer for data it already has.
- To take effect: refreshing the page applies `client.js`; the **version needs the `account-mesh` row switched off and on** (HMR re-activation) or a DSH restart.

State lives in `$DSH_HOME/account-mesh/` (`identity.json`, `peers.json`, `tickets.json`, `mesh.log`, all `0600`).
