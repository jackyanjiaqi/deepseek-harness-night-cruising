# Night Cruising

![Night Cruising: a rider crossing the river bridge toward the night city](docs/images/poster-night-cruising.jpg)

**A desktop distribution of DeepSeek Harness: every automatic timeout that would interrupt in-flight work is gone, so long tasks survive the night — plus a mesh across your devices.**

Website · [deepseek-harness.partyplay.top](https://deepseek-harness.partyplay.top) ｜ Download · [downloads](https://deepseek-harness.partyplay.top/downloads.html) ｜ Plugin picks · [plugins](https://deepseek-harness.partyplay.top/plugins.html) ｜ [中文](README.md)

---

## What this is

DeepSeek Harness (dsh) is a workbench for agents running long tasks. The stock distribution, however, spreads automatic timeouts everywhere: a deadline on model requests, an idle watchdog on streaming responses, connect and header limits on HTTP, a two-minute budget on tool calls. The task is making progress — and a timer cuts it down.

Night Cruising is an **independently maintained desktop distribution**, pinned to DeepSeek Harness `0.3.0-rc.3` (commit `181d6850adc0aee018af2e4d66def7f42f23e3be`). It does three things:

1. **Removes automatic timeouts that interrupt in-flight work** — only your own cancellation, real errors and transport state changes remain. Model-request limits are removed outright, not raised.
2. **Keeps operational deadlines adjustable** — tool calls, commands, persistent terminals, web fetch and LSP shutdown keep a boundary, all collected in the workspace's bottom "Night Cruising" bar: change and apply without restarting.
3. **Adds cross-device capabilities** — same-account mesh, phone approvals, document service and JLC compression ship as opt-in plugins.

The sign-in page and workspace use the Night Cruising theme: dark palette with a panorama of a motorcycle crossing the river bridge toward the night city. "Play music" loops the bundled synthesizer track.

## Highlights

| Capability | Detail |
| --- | --- |
| Long tasks run to completion | Auto-abort is removed from model requests, streaming idle waits, HTTP connect/header limits and MCP calls; only cancellation or a real error stops work |
| One settings bar | The bottom "Night Cruising" bar collapses to the music control and a timeout summary; expanding it groups, filters, resets and saves (`$DSH_HOME/night-cruising/timeouts.json`, applied live) |
| Multi-platform builds | macOS (dmg), Windows (exe installer), Linux (tar.gz / deb / AppImage), Android (Tauri / Flutter APK); desktop builds ship the terminal entry `resources/runtime/cli/bin/dsh` |
| Night theme | Dark workspace, bridge-at-night artwork and a home track; existing appearance preferences win |
| Companion plugins | Same-account mesh, document service and phone approvals — each installable on its own |

## Download

Get the latest build from the [downloads page](https://deepseek-harness.partyplay.top/downloads.html); the primary link points at the GitHub Release, with `.sha256` checksums alongside.

| Platform | Artifact | How to use |
| --- | --- | --- |
| macOS arm64 / x64 | `dmg` | Mount the image and drag the app into Applications |
| Windows x64 | `exe` | Run the NSIS installer |
| Linux x64 | `tar.gz` / `deb` / `AppImage` | Unpack and run `./night-cruising`; or `sudo apt install ./<file>.deb`; or make the AppImage executable and run it |
| Android | `Tauri APK` / `Flutter APK` | Install the APK directly; feature parity, Tauri is smaller and Flutter has the fuller interaction |

## Companion plugins

All six install independently; the distribution works fine without them.

| Plugin | What it does | Install |
| --- | --- | --- |
| [dsh-account-mesh](plugins/account-mesh/README.en.md) | Read-only mesh between DSH instances on the same account: remote sessions, workspaces and files over WebRTC with Ed25519 auth | `dsh-account-mesh@0.3.0-rc.3-20261216.1` |
| [dsh-phone-subaccount-mesh](plugins/phone-subaccount-mesh/README.en.md) | Independent subaccount sign-in, device discovery, WebRTC and encrypted relay, plus event tickets; entry under Settings → Subaccount mesh | `dsh-phone-subaccount-mesh@0.3.0-rc.3-20261216.1` |
| [dsh-doc-server](plugins/doc-server/README.en.md) | One document server per session: any working directory becomes a docs site with Markdown, Mermaid and a knowledge graph | `dsh-doc-server@0.3.0-rc.3-20261216.1` |
| [dsh-phone-approval](plugins/phone-approval/README.en.md) | Relays blocking approvals to your phone; the decision settles through the same path as a desktop click | `dsh-phone-approval@0.3.0-rc.3-20261216.1` |
| [dsh-mesh-safe-command](plugins/mesh-safe-command/README.en.md) | Local command library over the mesh: policy gates, one-time messageid codes and an invocation audit while the mesh stays read-only | `dsh-mesh-safe-command@0.3.0-rc.3-20261216.1` |
| [dsh-nc-workspace-fs](plugins/nc-workspace-fs/README.en.md) | Filesystem bridge for the sidebar directory tree: list with files, create and remove subdirectories; loopback only, removal needs a one-time token | `dsh-nc-workspace-fs@0.3.0-rc.3-20261216.1` |

Every plugin uses `0.3.0-rc.3-<date>.<n>` as its full version: the core version and the first qualifier follow the DeepSeek Harness release (`0.3.0`, `rc.3`), the second qualifier identifies the build (`YYYYMMDD.N`), and `engines.dsh` is `^0.3.0-rc.3`.

Always install with the **exact version** shown above: ranges such as `^0.1.0` or `*` never match a prerelease version, and `latest` moves with every publish, so a bare name may install a different build than the one documented.

Install by opening **Plugins → Add plugin** in DSH and entering the exact spec above, or through `plugin_manager`'s `install_bundle`. When an older version is installed, pick the new version in the plugin manager's version list to update.

## Explainer video

A Chinese explainer animation (v2, 207 s, 16 chapters) covering the release overview, plugin picks, JLC compression, hosted vault, phone approvals, remote workspaces, document service, overnight tasks, platforms and roadmap:

- [Landscape 1920×1080](tutorial/video/night-cruising-0.2.2-rc.5-20261129-wide.mp4) · [Portrait 1080×1920](tutorial/video/night-cruising-0.2.2-rc.5-20261129-portrait.mp4)
- [Script, timeline and reproduction notes](tutorial/video/README.md) · older v1 (114 s): [night-cruising-intro.mp4](tutorial/video/night-cruising-intro.mp4)

## Feature posters

Four portrait posters, one feature each. Click through for the full 1080×1920 image.

| JLC compression | Hosted vault | Phone approvals | Multi-platform |
| --- | --- | --- | --- |
| [![JLC compression](docs/images/posters/poster-01-jlc-compression.jpg)](tutorial/pictures/poster-01-jlc-compression.png) | [![Hosted vault](docs/images/posters/poster-02-vault.jpg)](tutorial/pictures/poster-02-vault.png) | [![Phone approvals](docs/images/posters/poster-03-phone-approval.jpg)](tutorial/pictures/poster-03-phone-approval.png) | [![Multi-platform](docs/images/posters/poster-04-four-platforms.jpg)](tutorial/pictures/poster-04-four-platforms.png) |

How the posters and copy are generated: [tutorial/pictures/README.md](tutorial/pictures/README.md).

## Quick start

You need Git, Node.js 24, pnpm 11.28.5 and native build tools for your platform. Run `npm ci --prefer-offline` once after cloning. Subsequent builds reuse Electron and external packages from the project root and fetch missing runtime assets as needed.

```sh
npm test      # verify the patch series and basic checks
npm run dev   # rebuild then launch a dev instance
```

`npm start` fills in the build on first launch and prefers the installed primary runtime; the dev Electron userData defaults to `~/.dsh/dev-desktop-user-data` so it never fights the installed app over the single-instance lock.

Building, packaging, patch maintenance, the timeout policy and site publishing are documented in the [engineering manual](docs/工程手册.md) (Chinese).

## Documentation

- [docs/工程手册.md](docs/工程手册.md) — launch from source, packaging, timeout table, bottom-bar settings, patch maintenance, site publishing
- [docs/七牛静态站点部署手册.md](docs/七牛静态站点部署手册.md) — Qiniu bucket, DNS, certificate renewal and release steps
- [tutorial/video/README.md](tutorial/video/README.md) — explainer script, timeline and reproduction
- [tutorial/pictures/README.md](tutorial/pictures/README.md) — feature posters and copy
- Plugin docs: `README.md` / `README.en.md` and `docs/DETAIL.md` in each plugin directory

## Upstream and credits

Upstream is [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness); this repository maintains its delta as a patch series without touching the upstream tree. The night-ride cover was produced with the built-in ImageGen. The final soundtrack is set to be "Night Cruising" by Kensuke Ushio from the *Ping Pong* soundtrack, pending a distributable recording; the bundled track is a 20-second original synthesizer loop.

## License

MIT
