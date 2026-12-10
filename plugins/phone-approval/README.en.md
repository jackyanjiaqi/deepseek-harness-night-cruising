# dsh-phone-approval · Phone approvals

**Relay DSH blocking approvals to your phone; tapping Allow or Reject settles the desktop approval exactly as a click would.**

Website · [deepseek-harness.partyplay.top](https://deepseek-harness.partyplay.top) ｜ Plugin picks · [plugins.html](https://deepseek-harness.partyplay.top/plugins.html) ｜ [中文](README.md)

![Paired approval channel on the phone](docs/images/channel-paired.jpg)

*Phone "Notification approvals" page: the channel is paired, showing the address `http://192.168.5.2:47920`, plugin `dsh-phone-approval`, device ID, pairing time and ack cursor.*

---

## What it solves

A long-running agent stops on an approval: run this command, write this file. You are in the kitchen, on the subway, in another room — and that desktop dialog just waits.

This plugin forwards the approval to your paired phone. You tap Allow and it is applied through the **same browser settle path** a desktop click uses (`PendingApproval.answer()`) — not a fabricated outcome, and not auto-approve.

With no phone paired, the plugin behaves exactly as if it were not installed.

## Highlights

| Capability | Detail |
| --- | --- |
| Desktop flow unchanged | It observes `approval/request` and calls `next()` **immediately**; the desktop dialog still appears, and whichever side answers first settles it |
| Same settle path | The phone decision goes through `client.js` into the real `answer()` — the same settle a desktop click performs |
| Only three decisions | `allowed-once` / `rejected` / `cancelled`; there is **no "always allow"** |
| No auto-approve | The relay never produces an outcome on its own, and there is no approval wait timer |
| Signed requests | Every request is signed with the device Ed25519 key; one-time nonces block replay; revoked devices get 401 (fail closed) |
| Concrete binds only | Binds specific LAN / Tailscale IPv4 addresses, never a wildcard; never touches the dsh webServer or account-mesh |
| Battery-friendly long poll | `/pa/v1/wait` keeps a single request parked in the background and returns the moment something happens, instead of a 1.5 s spin |
| Fully independent | No account-mesh dependency; turning account-mesh off leaves phone approvals working |

![Notification permission granted on the phone](docs/images/channel-permission.jpg)

*Same page in a later build: notification permission is `granted`, the ack cursor reads 48, with "poll now" and "unpair" actions. This channel is how the phone picks up pending approvals.*

## Install

In DSH open **Plugins → Add plugin** and enter:

```
dsh-phone-approval@0.2.3-alpha.4-20261210.1
```

Or use `plugin_manager`'s `install_bundle` with `dsh-phone-approval@0.2.3-alpha.4-20261210.1`. Always name the **exact version**: a bare name or `@latest` installs the older release, and ranges such as `^0.1.0` never match a prerelease version.

The plugin loads only after a **full quit and relaunch** of DeepSeek Harness. Afterwards **Settings → Phone approval channel** shows the pairing code and the available address.

## Getting started

1. Open **Settings → Phone approval channel** and note the **approval pairing code** (6 digits) and the **channel address** (e.g. `100.64.0.5:47920`).
2. On your phone open the "Notification approvals" page, enter address + code, and pair.
3. Trigger any action that needs approval on the desktop; the phone gets a notification.
4. Tap **Allow once** or **Reject**; the desktop dialog settles in step, and the phone receives an ack (applied / stale / settled-desktop).

> Three different codes exist — do not mix them up. The **approval pairing code** belongs to this plugin (phone "Notification approvals" page). The **device pairing code (C-2)** belongs to `dsh-account-mesh` (phone "Device trust" page). The **phone sign-in link** goes to the phone's "DeepSeek account" page.

## Configuration

```yaml
- id: phone-approval
  config:
    enabled: true          # false = unload entirely, zero behaviour difference
    phoneHost: 100.64.0.5  # omitted = auto (Tailscale first, then private IPv4; neither = channel disabled)
    phonePort: 47920       # omitted = 47920; 0 = OS-assigned
    pairCode: '123456'     # omitted = generated and written to the plugin log
```

To listen on several addresses at once use `phoneHosts: ['100.64.0.5', '192.168.5.2']`; each gets its own listener on the same port. Wildcard addresses are rejected.

## Security boundaries

- The phone channel is **enabled only when a Tailscale (CGNAT) or private IPv4 address exists**; it binds concrete addresses only, never `0.0.0.0`.
- Every phone request except pairing must be signed with the device key; unpaired, revoked, replayed nonce and out-of-window timestamps all return 401.
- The only submittable decisions are `allowed-once` / `rejected` / `cancelled`; there is no "always allow".
- **There is no approval wait timer**: a request stays pending until the desktop or the phone answers, or the caller cancels.
- The acceptance-injection channel is off by default and double-gated (`config.acceptanceTest` plus the `PHONE_APPROVAL_ACCEPTANCE=1` environment variable); it cannot be enabled in production.

## Learn more

- [docs/DETAIL.md](docs/DETAIL.md) — structure, end-to-end flow, route contracts, long polling, acceptance injection, phone integration

## License

MIT
