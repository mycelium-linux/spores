import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson, LOKI_PROJECTION_SCHEMA, selectCodexProjection } from "../../tools/codex-spore/provider-projection.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const bridge = path.join(root, "tools/codex-spore/codex-acp-bridge.mjs");
const mockAgent = path.join(root, "fixtures/codex-spore/mock-acp-agent.mjs");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "fpl-codex-projection-test."));
const projectionFile = path.join(temp, "projection.json");
const port = 49700 + Math.floor(Math.random() * 200);
let child;
let rpcId = 1;

function projection(revision, { entryOverrides = {}, omitEntries = false, expiresAt = Date.now() + 300000 } = {}) {
  const entry = {
    provider_id: "bifrost",
    provider: "Bifrost self-hosted",
    kind: "self-hosted-bifrost",
    model: "fpl/coder",
    protocol: "openai-responses",
    base_url: "http://127.0.0.1:9/v1",
    credential: { handle: "geode://fungos/bifrost/local-key", kind: "host-mediated", exportable: false, replayable: false },
    mode: "api-key",
    route: "bifrost",
    context_window: 262144,
    max_output_tokens: 16384,
    capabilities: ["chat", "tools", "responses"],
    health: "up",
    ...entryOverrides,
  };
  const body = {
    schema: "fpl.provider.projection.v1",
    desktop_id: "alpha",
    source: "loki-provider-catalog",
    catalog_revision: revision,
    generated_at: new Date().toISOString(),
    expires_at: new Date(expiresAt).toISOString(),
    providers: [{ id: "bifrost", display_name: "Bifrost self-hosted", kind: "self-hosted-bifrost", base_url: entry.base_url, health: { status: "up" }, revision: 1 }],
    harnesses: {
      codex: { mode: "api-key", route: "bifrost", entries: omitEntries ? [] : [entry], models: omitEntries ? [] : [entry.model] },
      opencode: { mode: "bifrost-openai-compatible", route: "bifrost", entries: [], models: [] },
      pi: { mode: null, route: null, entries: [], models: [], denied_reason: "no_compatible_host_mode" },
      "claude-code": { mode: null, route: null, entries: [], models: [], denied_reason: "bifrost_protocol_unsupported" },
    },
    denied: [],
  };
  return { ...body, digest: `sha256:${crypto.createHash("sha256").update(canonicalJson(body)).digest("hex")}` };
}
function writeProjection(value) { fs.writeFileSync(projectionFile, `${JSON.stringify(value, null, 2)}\n`); }
function wait(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
async function rpc(method, params = {}) {
  const response = await fetch(`http://127.0.0.1:${port}/v1/acp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }),
  });
  return response.json();
}
async function health() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      if (response.ok) return await response.json();
    } catch { /* not up */ }
    await wait(80);
  }
  throw new Error("bridge did not start");
}


function lokiProjection({ protocol = "openai-responses", subscriptionWidened = false } = {}) {
  return {
    schema: "fpl.loki.harness-projection.v1",
    desktop_id: "alpha",
    harness: "codex",
    generated_at: new Date().toISOString(),
    mode: "catalog-only",
    reason: "harness is catalog-only in this lane",
    models: [{
      schema: "fpl.loki.model.v1",
      id: "fpl/yggdrasil-responses",
      connection_id: "conn_responses",
      desktop_id: "alpha",
      provider: "yggdrasil",
      protocol,
      health: "healthy",
      context_tokens: 262144,
      max_output_tokens: 8192,
      capabilities: ["chat"],
    }],
    connections: [{
      id: "conn_responses",
      provider: "yggdrasil",
      protocol: "yggdrasil-openai",
      base_url: "https://ai.fpl.dev/v1",
      credential: { kind: "env", env: "FPL_YGGDRASIL_KEY", value_in_manifest: false },
      subscription_widened: false,
    }],
    secret_refs: ["FPL_YGGDRASIL_KEY"],
    config: null,
    subscription_widened: subscriptionWidened,
  };
}

try {
  const selected = selectCodexProjection(projection(1), { desktopId: "alpha" });
  assert.equal(selected.model, "fpl/coder");
  assert.equal(selected.config.model_provider, "fpl-loki");
  assert.equal(selected.config.model_providers["fpl-loki"].wire_api, "responses");
  assert.equal(selected.credential.handle, "geode://fungos/bifrost/local-key");
  assert.ok(!JSON.stringify(selected).includes("api_key"));
  const loki = selectCodexProjection(lokiProjection(), { desktopId: "alpha" });
  assert.equal(loki.source_projection, LOKI_PROJECTION_SCHEMA);
  assert.equal(loki.model, "fpl/yggdrasil-responses");
  assert.equal(loki.config.model_providers["fpl-loki"].env_key, "FPL_YGGDRASIL_KEY");
  assert.equal(loki.credential.kind, "env");
  assert.throws(() => selectCodexProjection(lokiProjection({ protocol: "openai-chat" })), /no compatible Codex Responses model/);
  assert.throws(() => selectCodexProjection(lokiProjection({ subscriptionWidened: true })), /widened subscription/);
  assert.throws(() => selectCodexProjection(projection(2, { expiresAt: Date.now() - 1 })), /expired/);
  assert.throws(() => selectCodexProjection(projection(2, { omitEntries: true })), /no compatible Codex model/);
  assert.throws(() => selectCodexProjection(projection(2, { entryOverrides: { credential: { handle: "geode://x", kind: "host-mediated", exportable: true } } })), /no compatible Codex model/);

  writeProjection(projection(1));
  child = spawn(process.execPath, [bridge, "--agent", mockAgent, "--codex-home", path.join(temp, "codex-home"), "--port", String(port), "--desktop-id", "alpha", "--projection", projectionFile, "--projection-refresh-ms", "100", "--projection-auto-restart"], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += String(chunk); });
  const started = await health();
  assert.equal(started.projection.status, "ok");
  assert.equal(started.projection.model, "fpl/coder");
  const init = await rpc("initialize");
  assert.equal(init.result.agentInfo.name, "mock-codex");
  const created = await rpc("session/new", { cwd: temp, name: "projection-test" });
  const id = created.result.sessionId;
  const prompted = await rpc("session/prompt", { sessionId: id, prompt: [{ type: "text", text: "projection canary" }] });
  assert.equal(prompted.result.stopReason, "end_turn");

  writeProjection(projection(2, { omitEntries: true }));
  await wait(450);
  const revoked = await health();
  assert.equal(revoked.projection.status, "denied");
  const denied = await rpc("session/prompt", { sessionId: id, prompt: [{ type: "text", text: "must fail closed" }] });
  assert.ok(denied.error);
  assert.match(denied.error.message, /provider projection denied/);

  writeProjection(projection(3, { entryOverrides: { model: "fpl/coder-v2" } }));
  await wait(450);
  const restored = await health();
  assert.equal(restored.projection.status, "ok");
  assert.equal(restored.projection.model, "fpl/coder-v2");
  console.log("projection ok: verified digest/config, fail-closed revocation, and refresh to a new model");
} finally {
  try { child?.kill("SIGTERM"); } catch { /* gone */ }
  fs.rmSync(temp, { recursive: true, force: true });
}
