# dsh-nc-omlx

Provider-side plugin: discovers the local omlx service and shares only its Responses API
with explicitly allowed subaccount mesh peers.

## What is exposed

- `GET /v1/models`
- `GET /dsh/models` (normalized, safe metadata)
- `POST /v1/responses`
- `GET/DELETE /v1/responses/{id}`

Management endpoints, model load/unload, Chat Completions and any other path are not exposed.
The omlx API key is injected on this machine only and is never sent to peers.

## Fail-closed sharing

Every plugin start has sharing disabled and an empty allow list. The local owner must enable
sharing and explicitly allow peers in Settings → oMLX sharing. `share.json` only restores
`deniedPeers` and the last displayed intent. A corrupt file fails closed.

Web routes (`/nc-omlx/api/state`) require an owner session and same-origin access; state
changes additionally require a loopback socket, POST, JSON and same-origin headers.

## No model limits

The provider does not add request timeouts, output-token limits, request budgets, or Chat
Completions fallback. Upstream `fetch` uses an undici Agent with `headersTimeout: 0` and
`bodyTimeout: 0`; streams are passed through chunk by chunk.
