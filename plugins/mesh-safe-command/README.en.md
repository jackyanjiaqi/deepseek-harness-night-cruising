# dsh-mesh-safe-command · Local command library

**A local quick-reply and command library that trusted mesh peers may invoke, behind policy gates, one-time codes and an audit trail.** The mesh stays read-only for everything else; this plugin adds explicitly gated local actions on top of it.

Website · [deepseek-harness.partyplay.top](https://deepseek-harness.partyplay.top) ｜ Plugin picks · [plugins.html](https://deepseek-harness.partyplay.top/plugins.html) ｜ [中文](README.md)

---

## What it is

- A **local** library of quick replies and functional commands that a **remote** peer may invoke over the mesh (account-mesh / phone-subaccount-mesh).
- Security is **pre-embedded policy** (the design's P1–P12 rules and the gate pipeline), not a human prompt at invocation time.
- Confidential stores (commands, bindings, drafts, state) live outside the workspace at 0700/0600, optionally AES-256-GCM encrypted with a keychain-held key; the audit log is append-only and masked.
- The wire carries **titles and one-time ids only** — never a command body.

## Install

In DSH open **Plugins → Add plugin** and enter `dsh-mesh-safe-command@0.2.3-alpha.4-20261210.1`, or use `plugin_manager`'s `install_bundle` with the same target. Always name the **exact version**: a bare name or `@latest` installs the older release, and ranges such as `^0.1.0` never match a prerelease version.

Then open **Settings → Local command library**, toggle *Globally enabled (external)* (a blocking confirm restates the safety hint), and check the commands you want remotely callable in *Remote open set*.

## Calling a peer

With the account-mesh adapter active the plugin registers `mesh_safe_command_remote`, deliberately split into two steps:

- `{ action: 'list', peer, sessionId }` — leases the peer's current command titles with their one-time `messageid`s. Nothing is sent.
- `{ action: 'send', peer, sessionId, messageid }` — spends exactly the id you chose. There is no title or body field on this step.

Ids are single-use and expire (300 s by default); a replay is refused and the caller lists again. The target host's own gates decide the result, and a denial comes back as `{ ok:false, stage, code }`. The phone adapter is inbound-only, so without account-mesh a send reports `peer-offline`.

## Gate flow

mesh verified + trusted → global enable (unbound only) → device whitelist → time window → kind whitelist → untrust same-domain → deny list → open set (bound: session selection, unbound: global selection; functional commands exempt) → session enable + lock → daily caps → messageid → off-command cap → generic throttle → execute + audit.

## Configuration (all optional)

`dataDir`, `encryptAtRest` (default true), `offCommandMaxMs` (3 d), `offCommandCapWindowMs` (30 m), `offCommandCapCount` (1), `perPeerDailyCap` (200), `perCommandPerPeerCap` (50), `messageIdTtlMs` (300 s), `defaultExposeNewSessions` (false), `requireTrustedOnly` (true), `allowUntrustFromSameDomain` (true).

## Tests

```
npm test
npm run test:client
```

## Known gaps

- The composer-header quick-reply dropdown still needs a composer-header slot and insert API; tracked as a follow-up.
- `response` commands reach the target Session through `sessionController.prompt`; when that seam is absent an invoke fails with `not allowed` instead of pretending success.
- `revokeTrust` stays injectable; its default uses `accountMesh.revokeTrust` and logs when absent.

## License

MIT
