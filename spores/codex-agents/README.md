# Codex agents Spore

`fpl.codex` is the Desktop-scoped Codex ACP adapter. It reuses the canonical
`mycelium:acp-agents` surface from `spores/acp-agents`; the only adapter change
is a package-specific config key, `agents/codex-acp.json`, so a Desktop can keep
Pi and Codex endpoints without whichever spore was installed last overwriting
the other.

## What is pinned

The package pins the module bytes. The Desktop profile separately records the
official adapter identity that the local supervisor is allowed to launch:

- official Codex CLI `@openai/codex` (version and package digest)
- official ACP adapter `@agentclientprotocol/codex-acp` (version and dist
  digest)
- the isolated per-Desktop `CODEX_HOME`
- the loopback ACP endpoint

No private Codex CLI auth cache is copied, parsed, or replayed. No token is
stored in the profile or the Spore.

## Auth is a separate consent gate

The profile has two distinct integrations:

1. **CLI device login** (`codex login --device-auth`) is the supported Codex
   CLI path. The user must enable device-code login in ChatGPT security
   settings and complete the browser code themselves.
2. **SIWC app OAuth** is a separate entitlement for an app-server owner. It has
   its own `client_id`, redirect URI, scopes, and consent. It is never treated
   as implicit permission to use a private CLI token or general inference.

`fpl-codex-spore.mjs login` and `.mjs siwc` only print the exact consent and
command; they exit `2` without executing. A login is only started if the user
explicitly sets `FPL_CODEX_USER_CONSENT=1` and passes `--execute`.

## Session lifecycle

`tools/codex-spore/codex-acp-bridge.mjs` is a transport supervisor around the
official ACP adapter. It does not implement Codex turns itself. It:

- starts the pinned official adapter as a child with the Desktop `CODEX_HOME`;
- forwards ACP `initialize`, `session/new`, `session/prompt`, `session/cancel`,
  `session/list`, `session/load`, `session/resume`, and mode/model requests;
- translates official `session/update` notifications to the bounded SSE shape
  the canonical spore consumes;
- keeps a bounded transcript and status projection for `session/transcript` and
  `session/status`;
- rejects client permission requests unless a host policy explicitly opted in;
- writes a usage receipt per completed turn with token counts and cost only.

The bridge binds `127.0.0.1` only. The canonical spore still talks to it through
`soil:http`, with the host allowlist naming that exact origin.

## Install

```sh
node tools/codex-spore/fpl-codex-spore.mjs install \
  --desktop-root /tmp/codex-desktop \
  --desktop-id alpha \
  --loam /path/to/loam \
  --codex-acp /path/to/codex-acp \
  --codex-cli /path/to/codex \
  --port 47824
```

The installer uses `loam install --allow-unsigned-dev` as the only package write
authority. It writes `spores/installs/<desktop>/codex.json`,
`spores/installs/<desktop>/codex.mcp.json`, and
`agents/codex-acp.json` inside that Desktop's VFS. It never writes
`~/.codex`, `~/.config`, or a global registry.

## Qualification

```sh
./tools/codex-spore/qualify.sh
```

The script uses disposable `/tmp` roots, a mock ACP agent for lifecycle tests,
and a real no-login `initialize`/`session/list` probe of the official adapter.
It does not log in, read credentials, start a production service, or promote a
package.
