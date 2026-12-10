# dsh-mesh-safe-command

Remote-invocable **local** command library over the mesh (account-mesh / phone-subaccount-mesh), with pre-embedded policy gates, one-time messageid codes, invocation audit, and a global draft area.

Design: `docs/sdd/01…10`. Dev log: `docs/sdd/daily/20261208/dev-log.md`.

## 安装

在 DSH 里打开 **Plugins → Add plugin**，填入 `dsh-mesh-safe-command@0.2.3-alpha.4-20261210.1`；或用 `plugin_manager` 的 `install_bundle`，target 同上。请写**精确版本号**：不带版本号或写 `@latest` 会装到旧版，`^0.1.0` 这类范围也不会匹配 prerelease 版本。

安装后打开 **设置 → 本地指令库**，勾选「全局启用（对外）」（阻塞式确认会复述安全提示），再在「远端开放集」里勾选允许远端调用的指令。

## What it is

- A **local** command library (quick replies + functional commands) that a **remote** peer may invoke over the mesh.
- Security is **pre-embedded policy** (10 §2 P1–P12 + §3 gate pipeline), not runtime human confirmation.
- The mesh stays read-only for everything else; this plugin's own ops/tools are the only gated local actions.
- Confidential stores (commands/bindings/drafts/state) are 0700/0600, outside the workspace, optionally AES-256-GCM encrypted with a keychain-held key; audit is append-only and masked.

## Layout

- `index.js` — host apply: storage, domain models, gates, remote ops, agent tools, owner-plane service + routes.
- `client.js` — browser half: settings section + slash discoverability.
- `src/` — store / state / library / bindings / drafts / messageid / throttle / audit / gates / quick-reply / protocol / routes / transport / remote-call (caller side).
- `test/` — node:test suites (core, host, routes).

## Run tests

```
npm test
```

## Known gaps (v1)

- Session composer top-right quick-reply dropdown: needs the composer-header/dock slot + composer insert API pinned; tracked as follow-up (client.js notes it).
- `response` commands reach the target Session through `sessionController.prompt` (`mode: 'queue'`), adopted by injection; when that seam is absent an invoke fails with `not allowed` instead of pretending success.
- `revokeTrust` stays injectable; its default uses `accountMesh.revokeTrust` and logs when absent.
- Eight-language locale: zh/en/ja/es/fr/de/ru/pt present; copy is minimal.

## Runbook

### Enable

1. Install the plugin (bundle row `mesh-safe-command` in `cordis.patch.yml`, or `plugin_manager.install_bundle` with `dsh-mesh-safe-command@0.2.3-alpha.4-20261210.1`).
2. Settings → 本地指令库 → toggle 全局启用 (blocking confirm restates the safety hint).
3. Check the commands you want remotely callable (全局开放集).

### Call a peer (caller side)

With the account-mesh adapter active the plugin registers `mesh_safe_command_remote`, deliberately split into two steps:

- `{ action: 'list', peer, sessionId }` — leases the peer's current command titles together with their one-time `messageid`s. Nothing is sent.
- `{ action: 'send', peer, sessionId, messageid }` — spends exactly the id the user/agent chose. There is no title or body field on this step.

The decider chooses the id; the sender never re-interprets text. The target resolves the id to its own stored command and admits that command's text, so a stray title cannot change it. Ids are single-use and expire (default 300s): a replay is refused and the caller lists again. The target host's own gates decide the result; a denial comes back as `{ ok:false, stage, code }`. The phone adapter is inbound-only, so without account-mesh a send reports `peer-offline` (08).

Security invariant: the wire carries **titles and one-time ids only** — never a command body. `session/list` returns `quickReplies` as `{ id, title }` (no `content`), `session/invoke` returns `{ sent, sessionId }` (no text, no internal command id), and the body stays on the target host where `session/invoke` resolves it. A caller can only guess the body from the title; what was actually sent is confirmed by reading the target Session afterwards.

### Config (cordis.patch.yml `config`, all optional)

`dataDir`, `encryptAtRest` (default true for confidential stores), `offCommandMaxMs` (3d), `offCommandCapWindowMs` (30m), `offCommandCapCount` (1), `perPeerDailyCap` (200), `perCommandPerPeerCap` (50), `messageIdTtlMs` (300s), `defaultExposeNewSessions` (false), `requireTrustedOnly` (true), `allowUntrustFromSameDomain` (true).

### Gate flow (10 §3)

mesh verified+trusted → global enable (unbound only) → device whitelist → time window → kind whitelist → untrust same-domain → deny list → open set (bound: sessionSelected / unbound: remoteSelected; functional exempt) → session enable + lock → daily caps → messageid → off-command cap → generic throttle → execute + audit.

### Test

```
npm test
```

### Follow-ups (need DSH runtime)

- `revokeTrust` end-to-end verification across both mesh transports.
- Real-network joint debug (account-mesh dual-host, phone).
- Styled Modal for the enable confirm (v1 uses blocking `confirm`).
