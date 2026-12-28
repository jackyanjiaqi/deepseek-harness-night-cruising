# dsh-mesh-omlx

Consumer-side plugin: selects a remote DSH's shared `omlx` service over the subaccount mesh
(`phoneMeshServices`) and exposes its model metadata plus a loopback-only Responses API bridge.

## Behaviour

- `remoteOmlx.select(peerId, serviceId?)` describes the peer's services and reads `GET /dsh/models`.
- `remoteOmlx.bridge()` starts `127.0.0.1:0` and returns `{ baseURL, token, providerId: 'dsh_omlx', models }`.
  The token is only returned to trusted host-side callers such as `dsh-codex-cli`; web routes never return it.
- The bridge requires `Authorization: Bearer <token>` on every request and compares fixed-length SHA-256
  digests. It provides `GET /v1/models`, `POST /v1/responses`, optional `GET/DELETE /v1/responses/{id}`,
  and `GET /health`. Chat Completions is not provided.
- Request bodies are forwarded unchanged. No `max_tokens`-style fields are added, no response is
  truncated, no request timeout is set (`requestTimeout = headersTimeout = timeout = 0`), and no
  retry/request-count/usage gating is performed.
- Model metadata is refreshed explicitly; there is no TTL timer.

## Web routes

`/mesh-omlx/api/state` (owner + same-origin GET), and local-owner same-origin JSON POST routes
`/api/connect`, `/api/select`, `/api/refresh`, `/api/bridge`. No token or key is returned.
