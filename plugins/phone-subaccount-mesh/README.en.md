# dsh-phone-subaccount-mesh · Subaccount mesh

**Independent subaccount identity for DSH: sign in, discover your other devices, message them end-to-end encrypted, and issue or claim event tickets.**

Website · [deepseek-harness.partyplay.top](https://deepseek-harness.partyplay.top) ｜ Plugin picks · [plugins.html](https://deepseek-harness.partyplay.top/plugins.html) ｜ [中文](README.md)

---

## Install

```sh
npm ci
archive=$(npm pack --silent)
dsh plugin --profile web add "file:$PWD/$archive"
```

Or, once published, enter `dsh-phone-subaccount-mesh@0.2.3-alpha.4-20261210.1` in **Plugins → Add plugin** / `plugin_manager`'s `install_bundle`. Always name the **exact version**: a bare name or `@latest` installs the older release, and ranges such as `^0.1.0` never match a prerelease version.

For source acceptance testing, start the subaccount backend with `npm run local`, then `npm ci && npm run local` here. The launcher uses the plugin's own DSH profile and defaults to port 8790; open the local launch link printed in the terminal, or `/phone-subaccount-mesh/` from the DSH settings entry **Subaccount mesh**.

## Configure the site and certificates

Open **Settings → Subaccount mesh** and fill in *Site and certificates*:

- the site URL used at registration;
- optional platform signing public key (importable manually for older sites);
- optional CA or self-signed TLS certificate (PEM or DER) for self-hosted HTTPS; public CAs may be left empty.

Saving the first site takes effect immediately. *+ Add site* keeps several sites with their own name, address, signing key and TLS certificate; *Make active* switches, which signs the old site's subaccounts out and requires a separate sign-in on the new one. The active site is remembered across restarts, and legacy single-site configuration is read as the current site. Settings live in this plugin's own `$DSH_HOME/phone-subaccount-mesh/site.json`.

## Remembered sign-in

The backend returns an access token, a refresh token and their expiries. DSH stores the refresh token and the encrypted device signing material per site, so a restart exchanges them for a fresh access token. A backend refusal removes the account; a temporary network failure shows *sign-in unverified* with a *verify again* action. Accounts saved by older versions, which kept only an access token, need one new sign-in after upgrading.

Signing out revokes the backend session and clears the local memory. How long a sign-in lasts is decided by the backend; connecting the device network manually does not extend it.

## Tickets

From the sidebar open **Subaccount tickets**, or *Go to tickets* in the subaccount settings. Pick a signing identity, publish a room, then use this event's certificate and digest to publish to the free ticket board, generate a private claim code, or issue targeted invitations to named subaccounts. Backend migration 017 grants ticket-issuing rights to existing and new subaccounts by default. Players can take an invitation offline and claim it later in the account center; the issuing DSH must be online when a device binds. See the [host and player steps](../../../deepseek-harness-nc-subaccount-backend/README.md).

## Both shells and optional plugins

The same package works on stock DSH and on the Night Cruising community build. The management page reuses the current DSH's local management session; the source launcher accepts `DSH_BIN` to pick a host binary.

With `dsh-account-mesh` enabled too, the host's registered primary-account panel appears in the subaccount settings navigation. That entry only switches DSH panels: the two networks keep separate sign-in, contacts, device keys and messages, and the primary-account plugin's install order and Tailscale presence play no part in subaccount authorization.

`node-datachannel` is an optional dependency. When either side declares relay-only, the page offers encrypted relay messaging; devices that predate the capability declaration can still attempt a direct connection manually. Until a direct link is up, messages use the relay.

`npm test` covers domains, devices and transport fallback.

## Privacy boundary

The platform sees authenticated devices, targets and timestamps; it never sees message plaintext. Device keys and domain state are stored per platform address and signing key under this plugin's `$DSH_HOME/phone-subaccount-mesh/`, with the plugin's private key encrypted by a passphrase — OS keychain integration is still pending.

## License

MIT
