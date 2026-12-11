import assert from "node:assert/strict";
import test from "node:test";
import {
  consumeConsent,
  consumeEntitlement,
  consumeGrant,
  consumeRevoke,
  consumeStatus,
  consumeUsage,
  verifySharedContract,
} from "../../tools/codex-spore/shared-lane.mjs";
import { createMemoryStore } from "/home/ajmwagar/work/fpl-managed-harnesses-consent-1209/tools/vfs-store.mjs";

const sharedRoot = process.env.FPL_MANAGED_HARNESSES_ROOT || "/home/ajmwagar/work/fpl-managed-harnesses-consent-1209";

test("shared contract is pinned and verified", () => {
  const result = verifySharedContract(sharedRoot);
  assert.match(result.lock.shared_commit, /^[0-9a-f]{40}$/);
  assert.ok(Object.keys(result.lock.files).includes("tools/harness-account.mjs"));
  assert.equal(result.lock.schemas.consent, "fpl.provider.consent-request.v1");
});

test("Codex consumes shared entitlement, consent, grant, status, revoke, and usage", async () => {
  const store = createMemoryStore();
  const base = { sharedRoot, store, desktopId: "alpha", vfs: "memory" };
  const official = await consumeEntitlement({ ...base, mode: "device-code", route: "official-cli" });
  assert.equal(official.decision, "allow");
  const replay = await consumeEntitlement({ ...base, mode: "device-code", route: "loki" });
  assert.equal(replay.decision, "deny");
  assert.ok(replay.reasons.includes("private_cli_token_replay"));

  const request = await consumeConsent({ ...base, mode: "device-code", route: "official-cli", scope: "once" });
  assert.equal(request.schema, "fpl.provider.consent-request.v1");
  assert.equal(request.status, "pending");
  assert.ok(request.request_id);
  assert.equal(request.login_executed, false);

  const before = await consumeStatus(base);
  assert.equal(before.status, "unauthenticated");

  const grant = await consumeGrant({ ...base, requestId: request.request_id, decision: "allow" });
  assert.equal(grant.allowed, true);
  const granted = await consumeStatus(base);
  assert.equal(granted.status, "granted");
  assert.match(granted.credential.handle, /^oph_/);
  assert.equal(granted.credential.provider_token, false);
  assert.equal(granted.credential.exportable, false);
  assert.equal(granted.credential.replayable, false);
  assert.equal(granted.provider_token_present, false);

  const usage = await consumeUsage({
    ...base,
    kind: "normalized",
    payload: [{
      schema: "fpl.provider.usage.v1",
      provider: "openai",
      harness: "codex",
      desktop_id: "alpha",
      session_id: "shared-lane-test",
      model: "gpt-test",
      route: "direct",
      source: "official-codex",
      tokens: { input: 10, output: 2, cache_read: 0, cache_creation: 0 },
      cost_usd: 0,
      content: "omitted",
    }],
  });
  assert.equal(usage.schema, "fpl.provider.usage.ingest@1");
  assert.equal(usage.records, 1);
  assert.equal(usage.content, "omitted");
  assert.equal(usage.written.length, 1);

  const revoke = await consumeRevoke({ ...base, reason: "test revoke" });
  assert.equal(revoke.status, "revoked");
  assert.equal(revoke.credential_removed, true);
  assert.equal(revoke.provider_logout_executed, false);
  const after = await consumeStatus(base);
  assert.equal(after.status, "revoked");
  assert.equal(after.credential, null);
  console.log("shared lane ok: pinned entitlement/consent/grant/status/revoke/usage consumed");
});
