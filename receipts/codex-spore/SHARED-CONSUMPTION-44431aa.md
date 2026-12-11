# Codex shared managed-harness consumption — 44431aa

Status: **reviewed and accepted**, 2026-12-12. No provider login, token reuse,
global config write, or production change.

## Reviewed consumption

Codex consumes the shared implementation without a second consent/entitlement
registry:

```text
requestConsent
getStatus
getConsentRequest / grantConsent
revokeConsent
evaluateEntitlement
ingestUsage
```

Schemas:

```text
fpl.provider.consent-request.v1
fpl.provider.consent-grant.v1
fpl.provider.status.v1
fpl.provider.revoke.v1
fpl.provider.entitlement.v1
fpl.provider.usage.v1
fpl.provider.usage.batch@1
fpl.provider.usage.ingest@1
```

Fields relied on:

```text
request_id
status
credential.handle
provider_token=false
exportable=false
replayable=false
entitlement.reasons
usage written/duplicates/content=omitted
```

No additional deny code is required.

## Canonical pin correction

The active Codex worktree still had:

```text
shared_worktree = /home/ajmwagar/work/fpl-managed-harnesses-consent-1209
shared_commit   = 11985fe...
```

This alignment commit corrects it to:

```text
shared_worktree = /home/ajmwagar/work/loki-inference-connections-1211
shared_commit   = 44431aa...
shared_receipts_commit = 44431aa...
```

The shared files are byte-identical between `44431aa` and the current canonical
head (`7ff76bd`); no schema or field changes exist. The shared-lane test and its
`createMemoryStore` import now use the canonical worktree.

## Evidence

- `node --test tests/codex-spore/*.test.mjs` → **6/6 pass**
- Shared consent pending → grant → status=granted → revoke → status=revoked
- Normalized usage ingest with content omitted
- No provider login, private token reuse, or global config write
- No secrets in receipts

## Blocker

The active worker branch was not rewritten. This commit is on
`integration/codex-shared-44431aa` on top of the active Codex HEAD and is
fast-forward ready.
