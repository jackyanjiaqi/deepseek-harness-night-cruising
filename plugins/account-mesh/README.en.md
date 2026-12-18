# dsh-account-mesh · Same-account mesh

**Multiple DSH instances signed in to the same DeepSeek account see each other's sessions, workspaces and files — read-only.**

Website · [deepseek-harness.partyplay.top](https://deepseek-harness.partyplay.top) ｜ Plugin picks · [plugins.html](https://deepseek-harness.partyplay.top/plugins.html) ｜ [中文](README.md)

![Devices and trust (P2P) card on the phone](docs/images/peer-trust.jpg)

*Phone "Devices and trust (P2P)": the peer is online, trusted and authenticated, link open, RTT 2 ms, with cumulative byte counters (↑1.7 KB / ↓2.8 KB).*

---

## What it solves

You have a long-running session on the office desktop. You get home, open the laptop, and want the other agent to build on that context — today that means copy-paste, or syncing the whole repository.

With this plugin, both machines signed in to the same account:

- the laptop's agent can call `mesh_session_list` to see the desktop's sessions, `mesh_session_read` for a window, `mesh_session_summary` to read and summarise a whole remote conversation in one call;
- it can also `mesh_workspace_list` that machine's directories and `mesh_file_read` text files;
- everything is **read-only**. No write, prompt, shell or arbitrary-command path exists.

No relay server, nothing uploaded to a cloud: the two machines connect **directly** over the LAN or a Tailscale tailnet through a WebRTC data channel, and the handshake authenticates them with Ed25519 device keys.

## Highlights

| Capability | Detail |
| --- | --- |
| Read-only whitelist | Fixed op whitelist; no write / prompt / shell / arbitrary-command path |
| Device identity | Ed25519 device key; nonce challenge on the data channel, bound to a local trust table |
| First contact is never auto-trusted | Unknown devices only appear in discovery; with same-account queuing enabled you get a **blocking dialog** and must choose |
| Revocation is durable | `revoked` is written to disk, so heartbeats and announce traffic cannot undo it; only an explicit re-pair clears it |
| Two discovery channels | UDP multicast for the physical LAN + `tailscale status` unicast probing for the tailnet (multicast does not cross Tailscale) |
| No timeouts | No RPC, connection or idle deadline — only your cancellation, a real error or a transport state change ends work |
| Optional MCP endpoint | With `mcpPort` set, the same read-only tools are exposed to external clients over MCP streamable-HTTP |
| Linked sessions (including local) | A local session can link remote sessions or local sessions; the Local tag follows online remote sessions and the auto-hide setting; the composer chip says **Linked remote sessions** for remote-only links, **Linked sessions** for mixed links, and **Linked local sessions** for local-only links; the prompt text groups remote and local items and tells the agent to use `mesh_session_fetch` (with `peer: local-test` for local sessions); local rows can jump to the left sidebar (requires the Night Cruising host patch) |

![DeepSeek account card on the phone (scheme E, owner Remote)](docs/images/account-owner-remote.jpg)

*Phone "DeepSeek account" card (scheme E, owner Remote): paste the launch-token URL to read the account and join the mesh; the desktop panel also renders a QR code for it.*

## Install

In DSH open **Plugins → Add plugin** and enter:

```
dsh-account-mesh@0.3.0-rc.3-20261216.1
```

Or use `plugin_manager`'s `install_bundle` with the same target. Always name the **exact version**: a bare name or `@latest` installs the older release, and ranges such as `^0.1.0` never match a prerelease version.

Per-platform native acceleration modules ship with the package (`native/`, named by platform); the Host loads only the one matching this machine. When that artifact is missing it falls back to segmented JSONL transfer — connection and vault are unaffected.

## Getting started

1. Install the plugin on two (or more) machines, **sign in to the same DeepSeek account**, restart DSH if prompted.
2. Open **Settings → Account mesh** and confirm discovery addresses show the LAN / Tailscale address.
3. Once the peer appears, click **Trust** to pair it — or call `mesh_peer_pair` from the agent.
4. Ask the agent to do the work:

```
Look at the most recent sessions on my other machine and summarise the progress
```

The agent will call `mesh_peers` → `mesh_session_list` → `mesh_session_summary` on its own.

## Agent tools

`mesh_status`, `mesh_peers`, `mesh_session_list`, `mesh_session_read`, `mesh_session_index`, `mesh_session_summary`, `mesh_session_fetch`, `mesh_workspace_list`, `mesh_file_read`, `mesh_peer_pair`, `mesh_peer_forget`.

`mesh_session_fetch` pulls a whole session through the JLC binary block channel into local memory and returns the projected transcript; `mesh_session_summary` pages through an entire remote session and returns plain text, so one call can summarise a remote conversation.

## Hosted vault

Opening a remote session from the phone follows "hot open → fall back to JLC block pull → auto-deposit": the archive crosses the wire once, afterwards only a small key changes hands; ciphertext stays local and the opening key is released per generation by the remote peer.

![Vault page on the phone](docs/images/vault-waiting.jpg)

*Phone vault page (empty state, no trusted device yet): it spells out the automatic flow after a session is chosen and waits for a dsh device.*

## Security boundaries (please read)

- **Read-only**: there is no path that writes back to the remote, and remote session logs are never rewritten.
- **First trust needs your click**: `autoTrustSameAccount` is off by default. A same-account tag is self-reported and can be spoofed on a LAN, so human confirmation is the default.
- **Revocation does not lift itself**: a revoked device must be explicitly re-trusted.
- **LAN and tailnet only**: crossing the public internet needs self-hosted signalling and STUN/TURN, which is not implemented.
- **File scope**: reads are limited to workspaces, session working directories and `allowRoots`, validated after `realpath` (TOCTOU is not fully eliminated).
- **Managed endpoints may not work**: corporate EDR or forced VPN commonly blocks ICE UDP; the symptom is "discovers, exchanges signalling, then the connection fails after the timeout".
- **State files**: `identity.json`, `peers.json`, `tickets.json`, `mesh.log` under `$DSH_HOME/account-mesh/`, all `0600`.

## Learn more

- [docs/DETAIL.md](docs/DETAIL.md) — full capabilities, routes, config fields, limitations, changelog
- [docs/托管保险柜与本地缓存.md](docs/托管保险柜与本地缓存.md) — hosted-vault protocol design
- [docs/JSONL会话数据压缩.md](docs/JSONL会话数据压缩.md) — JLC compression container format
- [docs/RELEASE.md](docs/RELEASE.md) — pre-release checklist

The design follows the distribution's no-timeout policy: no deadline ever interrupts in-flight work; only caller cancellation, real errors and transport state changes end it.

## License

MIT
