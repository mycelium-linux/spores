# Codex Spore — official ACP adapter and consent-gated login

Status: **implemented and mock-qualified**, 2026-12-12, on `agora-one`.
No production promotion, no provider login, no account consent, no credential
read/copy, no global config write, and no shared ACP-endpoint overwrite.

## Coordinate with the main Pi worker

The existing Pi worktree `/home/ajmwagar/work/fpl-pi-spore-1209` was inspected
and reused as the pattern, not modified. Coordination points:

- canonical Spore package and `loam install` lifecycle are reused;
- `soil:agents` / `mycelium:acp-agents` remains the only agent contract;
- Codex writes `agents/codex-acp.json`, never the Pi/shared `agents/acp.json`;
- no second registry, harness, MCP registry, task store, or executor;
- no global `~/.pi`, `~/.codex`, extension, or service change.

## Pinned adapter identity

| Item | Value |
|---|---|
| `fpl.codex` package digest | `c88f90c7d56f7b609f51d81048c5915ed310406ee45076395f8ab22995c32a6f` |
| module SHA-256 | `6ab1a8e907e68aeda11a6d6a2d35c4b5103d3cb4e8be656d3f1ac83f7c118d60` |
| official ACP adapter | `@agentclientprotocol/codex-acp@2.1.1` |
| official Codex CLI | `@openai/codex@0.159.3` (`codex-cli 0.159.3`) |
| official adapter dist SHA-256 | `c615aa7284d829e490224da424561fd48b8eb5a29fa5646de52c6547b9b8bbb1` |

The adapter is unmodified. The bridge supervises official `codex-acp`, which
starts the official Codex app-server. The Spore module only projects ACP into the
canonical `mycelium:acp-agents` surface.

## Implemented artifacts

```text
spores/codex-agents/                 fpl.codex Spore package + module + lock
tools/codex-spore/codex-acp-bridge.mjs
                                     loopback official-adapter supervisor
tools/codex-spore/fpl-codex-spore.mjs
                                     Desktop install/auth-consent manager
tools/codex-spore/project-mcp.mjs    WIT-derived MCP projection
tools/codex-spore/qualify.sh         disposable qualification
tests/codex-spore/                   bridge, manager, official-adapter tests
fixtures/codex-spore/mock-acp-agent.mjs
receipts/codex-spore/qualification/  actual disposable receipts
```

## Auth / entitlement separation

`login` and `siwc` are separate consent-gated paths:

- `login` defaults to `codex login --device-auth` and exits `2` with
  `executed: false`. It only executes when the user sets
  `FPL_CODEX_USER_CONSENT=1` and passes `--execute --yes`.
- `siwc` is a separate app-owned OAuth entitlement with its own client,
  redirect, resource, and scopes. It returns `executed: false`; no private CLI
  token is reused.
- API-key and enterprise-access-token are separate billing routes.
- The profile stores no token or auth cache. Mock login writes
  `credentials: "none"` only.

## Shared managed-harness lane consumption

The Codex Spore does **not** own a second consent, entitlement, handle, or
usage-validation registry. It pins and calls the shared lane from
`/home/ajmwagar/work/fpl-managed-harnesses-consent-1209` at code commit `11985fe` (receipts commit `44431aa`):

- `tools/codex-spore/shared-contract.lock.json` pins the shared file hashes and
  schemas.
- `tools/codex-spore/shared-lane.mjs` verifies the pin, then calls the shared
  `harness-account.mjs`, `provider-policy.mjs`, and `usage-ingest.mjs`.
- Manager `login`/`siwc` create the shared pending consent request; `status`
  includes shared status; `logout` calls shared revoke. Actual Codex CLI login
  remains a separate user-authorized harness action.
- Usage records can be validated/ingested through the shared normalized sink.

Consumed schemas: `fpl.provider.consent-request.v1`, `consent-grant.v1`,
`status.v1`, `revoke.v1`, `entitlement.v1`, `usage.v1`,
`usage.batch@1`, and `usage.ingest@1`. The Codex lane relies on
`request_id`, `status`, `credential.handle`, `provider_token=false`,
`exportable=false`, `replayable=false`, `entitlement.reasons`, and
`content="omitted"`. No additional deny code is required.

Disposable qualification proves shared consent pending -> grant ->
`status=granted` -> revoke -> `status=revoked`, plus normalized usage ingest,
with no provider login or token replay.

## Unified Loki provider catalog consumption

The shared Loki catalog lane is at
`/home/ajmwagar/work/fpl-loki-catalog-1211`, branch
`feat/loki-provider-catalog-1211`, based on the consent/entitlement worktree
commit `44431aa`. It produces the Desktop-scoped canonical projection:

```text
providers/<desktop>/projection.json   schema fpl.provider.projection.v1
```

The Codex lane now consumes that projection automatically:

- `tools/codex-spore/provider-projection.mjs` verifies Desktop id, schema,
  revision, digest, expiry, revocation, protocol, route, and entitlement.
- Only `openai-responses` entries on the `bifrost`/`api-key` route are admitted
  to Codex. Subscription, unknown, exportable, replayable, expired, or revoked
  entries fail closed.
- The selected entry generates a server-controlled `CODEX_CONFIG` with the
  logical Bifrost base URL and model. It carries only an opaque `geode://`
  handle; no provider key is written into the profile, bridge, or transcript.
- `codex-acp-bridge.mjs --projection ...` polls for changes. A revoked/expired
  projection denies new prompts immediately; with
  `--projection-auto-restart` a changed valid projection restarts the official
  adapter after in-flight work drains so new sessions use the new model.
- Manager `install`/`serve`/`bridge-command` accept
  `--provider-projection`, `--provider-projection-vfs`, and the canonical
  `providers/<desktop>/projection.json` target.

Canonical alignment: the shared Loki worker landed
`fpl.loki.harness-projection.v1` in
`/home/ajmwagar/work/loki-inference-connections-1211` at code `d9a38e8` /
receipts `1241d08`. The landed Codex projection contains only a chat model, so
the Codex consumer correctly fails closed for lack of a Responses route. The Codex consumer now
accepts that canonical projection as well as the compatibility
`fpl.provider.projection.v1` view, and still admits only a Responses-compatible
Codex entry with an env/opaque handle reference.

Real Bifrost discovery evidence is in
`/home/ajmwagar/work/fpl-loki-catalog-1211/receipts/real-bifrost-canary/summary.json`.
It used the existing authorized Bifrost key only through an environment variable
for model listing, never in a receipt. Bifrost exposed the local `fpl/llm` chat
alias but no Responses-capable local model, so the Codex projection failed
closed as designed. Pi/OpenCode continue through their own lanes; the missing
local Responses model is a hardware/protocol blocker for a real Codex task.

Catalog canary evidence is in
`/home/ajmwagar/work/fpl-loki-catalog-1211/receipts/catalog-canary/summary.json`:
OpenRouter/OpenCodeGo/custom API-key providers plus Bifrost-discovered
UMIE/Yggdrasil models; Codex admitted only the Responses-compatible models,
OpenCode admitted chat/responses, Pi/Claude/Theseus failed closed, refresh
advanced revision/digest, and revoke removed the provider from the next
projection. No secret material is present.

Codex provider-projection test receipt:
`receipts/codex-spore/qualification/projection-test.txt`.

## Codex MCP configuration projection

Epic `mcp-dbec2f0074b7f2ff` adds a per-Desktop Codex MCP projection on top of the
qualified adapter:

- `tools/codex-spore/mcp-projection.mjs` consumes the canonical
  `loamd image exports` WIT catalog and an explicit Desktop MCP grant.
- The grant names the actor, Desktop, image, socket, policy, `loam-mcp` binary,
  and exact allowed tool names. No blanket tool grant.
- Only read-only tools are admitted. Every projected tool must be in both the
  canonical WIT catalog and the grant.
- The projection emits a scoped `mcp_servers.fpl-codex-live-image` config with
  `command`, `args`, `enabled_tools`, `disabled_tools`, and timeouts.
- Bridge loads `--mcp-projection` and merges it into the per-Desktop
  `CODEX_CONFIG`; manager stores the binding in the Desktop profile.
- No global Codex/MCP config is written.

Actual canary (`receipts/codex-mcp/qualification/summary.json`):

- existing scoped live image `b`, actor `avery@fpl.dev`, Desktop `fpl`;
- canonical catalog digest
  `sha256:85b01dd37543ed33bc9e4e14304b0c6aae7bcc83d55a84acf7686e8ea4b5093b`;
- actual MCP `tools/list` exposed `demo_vfs_shot_shot_0_1_0_take`;
- actual MCP `tools/call` returned a 67-byte PNG,
  SHA-256 `57a7996bb7259ef40a566aaaa745fea145cf52d69d527d8a75c445f7c9120ff6`;
- Codex `mcp list --json` recognized `fpl-codex-live-image`;
- no credential material and no global config wrote.

The canary used the existing MCP/Loam live-image path and did not modify the
Loam/MCP owner worktrees. A real Codex agent-initiated MCP call still needs an
authorized Codex model/login; the current local catalog has no Responses model.

## Epic vertical slice status

The epic integration owner landed
`feat/epic-mcp-ec200d692faf15ba` at code `78bff4e` / final docs `6e78997`
with `epic-summary.json status=pass`, 42/42 tests, local Bifrost -> Pi/OpenCode
`MOCK_OK`, a real existing Pi/opencode-go `ROUTE_OK.txt` task, usage, revoke,
and beta isolation. Codex remains a separate branch at `bbf7b4b` with 6/6
tests and was not force-merged. Hosted Bifrost `/v1/models` still returns 401
without a Geode lease, and no DGX Spark text model is available.

## Actual disposable canary results

Evidence: `receipts/codex-spore/qualification/summary.json`

- `fpl.codex` installed through canonical `loam install`; package digest matched
  `spore.lock` in both Alpha and Beta Desktop roots.
- Alpha and Beta had the same package digest and distinct `CODEX_HOME` paths.
- The shared `agents/acp.json` was not created/overwritten; Codex wrote
  `agents/codex-acp.json`.
- Device-login and SIWC consent commands both exited `2` with `executed: false`.
- Mock login in Alpha wrote `credentials: "none"`; Beta stayed logged out.
- Through the real Spore command path (`loam run ... codex-agents`) against the
  bridge:
  - session created: `mock-1`;
  - real second prompt accepted in the same session;
  - status reported `inputTokens=30`, `outputTokens=12`, `contextTokens=42`,
    `turns=2`;
  - transcript returned 4 turns;
  - permission request was denied and ended `refusal`;
  - slow turn was cancelled through `codex-agents interrupt`; phase became
    `paused`.
- Usage receipts: 4 records, schema `fpl.codex.usage.receipt@1`, all
  `content: "omitted"`, no prompt/response fields and no prompt text.
- Official adapter no-login probe: `@agentclientprotocol/codex-acp 2.1.1`,
  `initialize` + `session/list` succeeded, 0 existing sessions, no login
  attempted.
- Uninstall removed the Desktop profile/MCP/Codex endpoint, retained installed
  package generations, and preserved user work.
- Unit tests passed:
  - `bridge ok: 3 usage receipts, lifecycle and permission denial passed`
  - `manager ok: Desktop isolation, no global endpoint overwrite, consent gate, mock login, uninstall retention`

## Blockers / exact user actions

1. **Actual Codex login is blocked by user consent.** Enable device-code login
   in ChatGPT security settings (personal or workspace admin), then authorize
   `codex login --device-auth` with the user's own account.
2. **SIWC is blocked by app-owner consent.** Register/approve the separate SIWC
   OAuth app and its scopes. This work does not claim general inference
   entitlement.
3. **PR push is blocked in this environment.** The only available GitHub key
   authenticates read-only (`ERROR: The key you are authenticating with has been
   marked as read only`), and no forge credential was used. The review handoff
   is branch `pi/codex-spore-1209` based on `886ebde`. Exact commit/patch/bundle
   hashes are in the adjacent handoff file:

   ```text
   /home/ajmwagar/src/codex-spore-1209.HANDOFF.txt
   /home/ajmwagar/src/codex-spore-1209.patch
   /home/ajmwagar/src/codex-spore-1209.bundle
   ```

   Draft compare path (not live until the branch is pushed):
   `https://github.com/mycelium-linux/spores/compare/main...pi/codex-spore-1209`.
4. **No production Desktop promotion was attempted**, by instruction.

## Not changed

- No provider login, credential read, auth-cache copy, proxy, or TLS
  interception.
- No global `~/.codex`, `~/.pi`, `~/.config`, extension, or service change.
- No production package promotion, DNS, website, or customer state.
- No second agent registry, harness, task store, or executor.

## Reproduction

```sh
cd /home/ajmwagar/work/fpl-codex-spore-1209
./tools/codex-spore/qualify.sh
```
