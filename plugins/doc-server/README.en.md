# dsh-doc-server · Document service

**One document server per session: turn any working directory into a browsable docs site, right beside the conversation.**

Website · [deepseek-harness.partyplay.top](https://deepseek-harness.partyplay.top) ｜ Plugin picks · [plugins.html](https://deepseek-harness.partyplay.top/plugins.html) ｜ [中文](README.md)

![Document service UI sketch](docs/images/doc-service.jpg)

*The "Document service" tab inside a session: file tree on the left, rendered Markdown on the right, `CATALOG.md` at the top.*

---

## What it solves

The agent has written a dozen design documents, dozens of daily notes and a pile of screenshots. Reading them leaves two options: open each one in an editor, or ask the agent to paste them into the conversation — the latter is long, messy and eats context.

This plugin moves the documents into the session: every session owns a document service that treats any working directory as a root and serves a local site, rendering Markdown, the file tree, Mermaid and a directory knowledge graph. No window switching, no copy-paste.

It is a faithful replica of `cmd_tools/doc-server` (same `lib/`, `public/`, `/raw`, `/api/document`, `/graph`); the only difference is that **root, port and instances are managed per session**.

## Highlights

| Capability | Detail |
| --- | --- |
| In-session tab | A "Document service" entry appears in the View tabs beside the session title, embedding that session's own page |
| Any working directory | Right-click a directory in the sidebar to start or switch root, reusing the same port and URL |
| Right-click locate | Starts with the session workspace root when needed, then locates the file; out-of-root paths report a clear error |
| Full rendering | Markdown, file tree, pre-rendering, Mermaid and the directory knowledge graph that builds `CATALOG.md` |
| Agent integration | The `doc_server` tool renders links as an "open in document service" button inside the conversation |
| Service roster | Settings → Document service lists every running instance (session title, address, port, root, last locate) with one-click jump |

## Install

In DSH open **Plugins → Add plugin** and enter:

```
dsh-doc-server@0.2.3-alpha.4-20261210.1
```

Or use `plugin_manager`'s `install_bundle` with `dsh-doc-server@0.2.3-alpha.4-20261210.1`. Refresh the page after installing. Always name the **exact version**: a bare name or `@latest` installs the older release, and ranges such as `^0.1.0` never match a prerelease version.

If you run Night Cruising and want the tab to switch automatically after a right-click locate, apply the conversation view-selection patch from the repository (`patches/deepseek-harness/0.2.2-rc.5/011-view-selection.patch`). Without it, locate and jump still update the URL — you just click the tab yourself.

## Getting started

1. Open any session and click the **Document service** tab next to its title.
2. The first time it asks for a root — the session workspace root by default.
3. To switch: right-click a directory in the workspace file tree → **Switch directory**.
4. Ask the agent for a file link:

```
Open docs/DETAIL.md in the document service for me
```

The agent calls `doc_server({ action: "open", file: "docs/DETAIL.md" })` and a clickable card appears in the conversation.

## Security boundaries

- The document service has **no authentication of its own** and binds loopback `127.0.0.1` by default.
- `bindHost: 0.0.0.0` exposes the documents to the LAN — do not change it unless you really mean to.
- Each iframe runs on its own port; in-page navigation comes back only through `postMessage`, and the plugin never reads iframe DOM.
- Service instances do not survive a DSH restart; the roster only lists what is running now.

## Configuration

Optional overrides in the profile's `cordis.patch.yml`:

```yaml
- id: doc-server
  config:
    bindHost: 127.0.0.1          # loopback only by default
    graphFileNames: [CATALOG.md] # knowledge-graph entry file names
    ignoreDirs: [.git, node_modules, dist]
```

## Learn more

- [docs/DETAIL.md](docs/DETAIL.md) — entry points, behaviour semantics, limitations, patch notes

## License

MIT
