# Epic `mcp-ec200d692faf15ba` — Codex lane report

Date: 2026-12-12  
Worker: Managed-Codex-launch (`25d49df3`, pid 2237834)  
Constraint: canary only; no production promotion, no new account consent, no
secret material in receipts.

## Delivered / reviewed

### Codex lane

Worktree `/home/ajmwagar/work/fpl-codex-spore-1209`, branch
`pi/codex-spore-1209`.

- pinned official `@agentclientprotocol/codex-acp@2.1.1` + official Codex
  `0.159.3` app-server adapter;
- Desktop-scoped `fpl.codex` Spore and manager;
- official device-login and separate SIWC consent gates;
- real create/prompt/status/transcript/permission-deny/interrupt lifecycle;
- content-free usage receipts;
- consumes the shared managed-harness consent/entitlement/revoke/usage lane
  from code commit `11985fe` (receipts `44431aa`) via a pinned contract lock, not a second registry;
- consumer for canonical Loki projection:
  - `fpl.loki.harness-projection.v1`
  - compatibility `fpl.provider.projection.v1`
  - only Responses-compatible authorized Bifrost/api-key entries;
  - verify Desktop, schema, digest/expiry where present, revocation, protocol,
    entitlement, handle safety;
  - fail closed on revoked/expired/missing/incompatible projection.

Evidence: `receipts/codex-spore/`, `receipts/codex-spore/qualification/`.

### Catalog / Bifrost lane

Worktree `/home/ajmwagar/work/fpl-loki-catalog-1211`, branch
`feat/loki-provider-catalog-1211`.

- compatibility provider catalog and real Bifrost discovery helper;
- canonical owner remains the shared Loki worker
  `/home/ajmwagar/work/loki-inference-connections-1211`
  (`fpl.loki.catalog.v1` / `fpl.loki.harness-projection.v1`);
- real Bifrost model-list discovery used the existing authorized key only
  through an environment variable; the key is absent from receipts;
- Bifrost exposed the local `fpl/llm` chat alias and the Mac Studio Qwen decision
  model, but **no Responses-capable local model**;
- Codex correctly failed closed; OpenCode projected `fpl/llm`; Pi/Claude/Theseus
  stayed denied or catalog-only.

Evidence: `receipts/catalog-canary/`, `receipts/real-bifrost-canary/`.

### Reviewed peer evidence

- Shared Loki worker `be7f1e66` landed the canonical connection manager at
  code `d9a38e8` / receipts `1241d08` with add/test/list/update/revoke/infer,
  SSRF denial, consent, projection, usage, fallback, and fixture Pi/OpenCode
  inference receipts. I reviewed its actual Codex projection
  (`fpl.loki.harness-projection.v1`); it contains only a chat model, so the
  Codex consumer correctly fails closed for lack of a Responses route.
- Pi worker `a9fd6ede` has canonical owner/dispatch and live Pi canary evidence;
  its catalog Pi run receipt is still blocked on missing auth/SIGKILL.
- OpenCode worker `2238194` owns the second catalog consumer.
- Claude worker `2237968` remains official-auth/catalog-only.

## Vertical slice landed

The integration owner landed the epic vertical slice on branch
`feat/epic-mcp-ec200d692faf15ba` in
`/home/ajmwagar/work/loki-inference-connections-1211`:

- code `78bff4e`
- final docs `6e78997`
- `receipts/epic-mcp-ec200d692faf15ba/epic-summary.json` — `status: pass`
- 42/42 integration tests
- local Bifrost -> Pi/OpenCode `MOCK_OK`
- real existing Pi/opencode-go task created `ROUTE_OK.txt` with cost
  `0.000235662`; existing credential, no new consent
- real Mac Studio Yggdrasil discovery/inference
- revoke/reprojection and beta isolation
- leak scan pass

Codex remains a separate repository/branch and was **not force-merged**:
`bbf7b4b`, 6/6 Codex tests. The landed Codex projection was reviewed and
correctly fails closed because it contains only a chat model, not a Responses
model.

Known blockers remain: hosted Bifrost `/v1/models` 401 and no `bifrost-client`
Geode lease; no DGX Spark text model; no live UMIE/Yggdrasil owner response; no
canonical remote.

## Chain status

| Stage | Status | Evidence / blocker |
|---|---|---|
| Desktop install | qualified | Codex disposable install + package digest + user-work retention |
| Provider registration | qualified | catalog add for API-key and Bifrost self-hosted records |
| Discovery | real Bifrost listing + UMIE/Yggdrasil fixture | 464 Bifrost models, local `fpl/llm`; no Responses local model |
| Bifrost route | real model list; no paid route used | one 16-token probe fell back to OpenRouter/Reka (`$0.00003068`); no further call |
| Managed Pi | peer-qualified | Pi canary session finished with owner/transcript; catalog Pi run blocked on auth |
| Real task | not qualified end-to-end | no local Responses model for Codex; Pi catalog run auth missing; external paid calls not authorized |
| Usage | Codex mock receipts + peer Loki fixture/Pi/OpenCode receipts | no prompts/credentials in receipts |
| Revocation / isolation | qualified | Codex projection revoke fails closed; catalog revoke removes provider; peer canary revoke preserves user work |

## Next MCP epic

Epic `mcp-dbec2f0074b7f2ff`: Codex MCP projection consumes canonical
`loamd image exports` WIT, explicit Desktop grants, and emits per-Desktop scoped
`mcp_servers` config. Actual live-image canary passed `tools/list` and
`tools/call` with a PNG receipt; Codex `mcp list` recognized the projected
server. No global config or blanket grants. See
`receipts/codex-mcp/qualification/summary.json`.

## Merge / review

- Codex branch commit: `c79eaa5`.
- Catalog compatibility branch commit: `a976f96`.
- Canonical Loki worker and Pi worker worktrees remain independent scratch
  branches with uncommitted/untracked files; no canonical integration remote was
  discovered.
- Coordination messages with exact paths/contracts were queued to the integration
  owner (`2238449`), Pi (`2237768`), OpenCode (`2238194`), and Claude (`2237968`).
- Recommended merge order: canonical Loki connection manager -> Pi/OpenCode
  consumers -> Codex projection consumer. Do not register the compatibility
  catalog as a second authority.

## Blockers

1. **No local Responses-capable text model** on Bifrost; this blocks a real
   official Codex task through the local catalog.
2. **Actual Codex device/SIWC login not executed**; requires user or workspace
   consent.
3. **One paid fallback probe was made inadvertently** (`fpl/llm` -> OpenRouter,
   ~`$0.00003068`). No further paid call; this is disclosed for the epic.
4. **Pi catalog run** still reports missing auth/SIGKILL in the Pi worker receipt.
5. **Canonical merge target/PR** is unavailable; artifacts are local
   branch/patch/bundle handoffs.
6. No production promotion or global harness config write.

## Artifacts

- `/home/ajmwagar/src/codex-spore-1209.HANDOFF.txt`
- `/home/ajmwagar/src/loki-provider-catalog-1211.HANDOFF.txt`
- `/home/ajmwagar/work/coordination-codex-spore-e64c1a2a.md`
- `/home/ajmwagar/work/coordination-catalog-be7f1e66.md`
