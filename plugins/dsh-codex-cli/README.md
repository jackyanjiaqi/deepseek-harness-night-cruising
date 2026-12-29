# dsh-codex-cli

Codex CLI front end for DSH.

## Responsibilities

- Discovers Codex in this order: `config.codexBin`, the user's saved manual selection, `PATH`
  (`ctx.subprocess.resolveExecutable('codex')`), then automatic candidates from the VS Code
  ChatGPT/Codex extension, the Codex desktop client, the plugin's own `@openai/codex` dependency and
  common standalone install paths. Every candidate is probed with `codex --version`; the Codex panel
  lists them with versions and lets the owner pick one (saved in `<dataDir>/codex.json`). Without a
  selection the newest supported candidate is used. Supported base version is 0.180.0 or newer;
  unsupported/unknown versions fail loudly instead of silently using an incompatible catalog.
- Generates a `model_catalog_json` by cloning a model template from the installed Codex build
  (`codex debug models`). Models with unknown context metadata are omitted rather than invented.
- Runs `codex exec --json` with the prompt on stdin (no argv length limit), streams JSONL events,
  consumes stderr concurrently, reports non-zero exits/errors/missing final agent messages
  truthfully, and cancels via process termination.
- Hosts a thin `codex app-server --listen stdio://` JSON-RPC front end
  (`initialize`/`thread/start`/`thread/resume`/`turn/start`/`turn/steer`/`turn/interrupt`).
  Server approval requests map to an explicit callback; without one they are declined (fail-closed).
- Injects `-c model_providers.dsh_omlx=...`, `-c model_provider="dsh_omlx"`,
  `-c model_catalog_json=...` and `-c approval_policy="never"` for remote runs. The bridge token is
  passed only through the explicit child env `DSH_OMLX_BRIDGE_TOKEN`; the omlx key never appears here.
- Does not set `stream_idle_timeout_ms`, request/stream retry caps, `max_tokens`-style fields or any
  request-count/usage/budget gate. No application-level model request timeout is added.

## Web routes

Owner + same-origin GET: `/codex-cli/api/state`, `/codex-cli/api/models?remote=1`.
Local-owner same-origin JSON POST: `/api/run` (NDJSON event stream), `/api/cancel`,
`/api/thread/start`, `/api/turn/start`. The bridge token is never returned.

## Local provider

When no `remoteOmlx` service is mounted (or `provider: 'local'` is selected), Codex runs with its
own local provider configuration; the plugin does not rewrite the user's `~/.codex/config.toml`.
