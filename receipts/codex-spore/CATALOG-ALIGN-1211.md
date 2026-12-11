# Codex canonical catalog alignment

Status: **reviewed and aligned**, 2026-12-12. No provider login, paid call, key
read, global config write, or production change.

## What changed

- Codex shared contract lock now points at the canonical Loki worktree:
  - root `/home/ajmwagar/work/loki-inference-connections-1211`
  - shared commit `7ff76bd5759132b162b247f085b28d63271064b8`
  - receipts commit `6e78997`
- `tests/codex-spore/shared-lane.test.mjs` defaults to the canonical worktree.
- Canonical producer alignment in the Loki worktree:
  - Codex projection accepts only `openai-responses`
  - only an explicitly authorized API-key/Bifrost connection is eligible
  - official subscription sessions remain catalog-only
  - `subscription_widened` remains false

## Contract ownership

- Canonical registry: `fpl.loki.harness-projection.v1` produced by
  `/home/ajmwagar/work/loki-inference-connections-1211`.
- `fpl.provider.projection.v1` in `/home/ajmwagar/work/fpl-loki-catalog-1211`
  remains a compatibility consumer view, not a second registry.
- Codex consumer reads the canonical projection and fails closed on missing,
  expired, revoked, non-Responses, or wrongly widened entries.

## Tests

```text
node --test tests/codex-spore/*.test.mjs
# 6 tests, 6 pass, 0 fail
```

Catalog compatibility lane:

```text
cd /home/ajmwagar/work/fpl-loki-catalog-1211
node --test tests/*.test.mjs
# 29 tests, 29 pass, 0 fail
```

## Evidence / limits

- Real Bifrost discovery exposed `fpl/llm` chat but no local Responses model;
  Codex correctly failed closed.
- One 16-token `fpl/llm` probe fell back to OpenRouter/Reka before the local
  limitation was understood, cost about `$0.00003068`; no further paid call.
- Actual Codex device/SIWC login still requires explicit user consent.
- No secrets are in this receipt or the projection.
