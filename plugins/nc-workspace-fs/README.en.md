# dsh-nc-workspace-fs · Workspace directory bridge

**The filesystem channel behind the sidebar's full directory tree.** The Night Cruising sidebar mixes Workspaces and on-disk directories in one tree, and lets you expand a directory, create a subdirectory, and remove a subdirectory. DSH exposes none of those three verbs to the browser, so this plugin adds them as loopback-only same-origin routes; the official packages stay unmodified.

Website · [deepseek-harness.partyplay.top](https://deepseek-harness.partyplay.top) ｜ Plugin picks · [plugins.html](https://deepseek-harness.partyplay.top/plugins.html) ｜ [中文](README.md)

---

## Why it exists

| DSH surface | What it lacks |
| --- | --- |
| `directoryPicker.list` | Returns child **directories** only; files are skipped |
| `workspaceFiles.list` | Includes files, but demands a session-derived scope confined to a Workspace root |
| `desktopFiles` | Opens and shows; never writes or deletes |
| `ctx.fs` | Complete, but Host-internal — not a Remote namespace the browser can reach |

## Routes

| Route | Method | Purpose |
| --- | --- | --- |
| `/nc-ws-fs/api/health` | GET | Capability probe, returns `{ ok, version }` |
| `/nc-ws-fs/api/list?root=&path=` | GET | List entries **including files**, directories first, then by name |
| `/nc-ws-fs/api/mkdir` | POST | `{ root, path, name }` creates a subdirectory |
| `/nc-ws-fs/api/remove` | POST | `{ root, path, confirm?, token? }` removes a directory (recursive) |

## Install

In DSH open **Plugins → Add plugin** and enter `dsh-nc-workspace-fs@0.2.3-alpha.4-20261210.1`, or use `plugin_manager`'s `install_bundle` with the same target. Always name the **exact version**: a bare name or `@latest` installs the older release, and ranges such as `^0.1.0` never match a prerelease version.

The tree's client half ships with Night Cruising (patches `010-workspace-directory-tree` and `012-workspace-directory-fs`). On stock DSH the routes work but nothing calls them.

## If the tree looks empty

The client bridge degrades silently: without this plugin, `available()` returns false, directory actions disappear and the tree shows Workspaces only. Check, in order:

1. the plugin is installed and enabled;
2. `GET /nc-ws-fs/api/health` returns `{ ok: true, version }`;
3. the directory really exists on disk.

The bridge does not read ignore files, so `.gitignore` is not the cause.

## Security model (stated plainly)

The root travels with each request, so the containment check only proves a path stays inside the root it declares — not that the caller may use that root. The three controls that do work:

1. **Loopback binding by default** (`bindHost: 127.0.0.1`). These routes can delete directories and the service has no authentication of its own.
2. **Every request passes the browser admission check** (`connection.requestRejection`).
3. **Non-empty removals need a one-time confirmation token** (120-second expiry, single use; an expired token re-issues the challenge).

Additionally: absolute paths only; `root` and `path` are both `realpath`ed before comparison, so a symlink escaping the root is rejected; the filesystem root cannot be removed; `name` may not contain a path separator; listings cap at 5000 entries.

## Configuration

```yaml
- id: nc-workspace-fs
  config:
    bindHost: 127.0.0.1
    maxRemoveDepth: 8
```

## Known limits

- No write, move, or rename.
- Only Night Cruising consumes these routes.
- Turning containment into real authorization needs a Host-side working-directory registry, which would touch the official workspace controller; not done here.

## License

MIT
