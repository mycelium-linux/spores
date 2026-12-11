#!/usr/bin/env node
/**
 * Consumer for the canonical Loki provider/model projection.
 *
 * The catalog producer owns provider facts. This module verifies the
 * Desktop-scoped projection and turns exactly one compatible Codex entry into a
 * server-controlled Codex provider config. It never reads a secret: the chosen
 * entry carries only an opaque host handle, and the launch wrapper must resolve
 * it through Geode/Bifrost.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

export const PROJECTION_SCHEMA = "fpl.provider.projection.v1";
export const LOKI_PROJECTION_SCHEMA = "fpl.loki.harness-projection.v1";

export function fail(message, detail = {}) {
  const error = new Error(message);
  error.detail = detail;
  throw error;
}
export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}
function digestBody(body) { return `sha256:${crypto.createHash("sha256").update(canonicalJson(body)).digest("hex")}`; }

export function verifyProjection(value, { desktopId = null, now = Date.now() } = {}) {
  if (!value || value.schema !== PROJECTION_SCHEMA) fail("provider projection schema is invalid");
  if (desktopId && value.desktop_id !== desktopId) fail("provider projection belongs to another Desktop", { expected: desktopId, actual: value.desktop_id });
  const expires = Date.parse(value.expires_at || "");
  if (!Number.isFinite(expires) || expires <= now) fail("provider projection is expired");
  const { digest, ...body } = value;
  if (!digest || digest !== digestBody(body)) fail("provider projection digest mismatch");
  const codex = value.harnesses?.codex;
  if (!codex) fail("provider projection has no Codex projection");
  if (codex.denied_reason) fail(`Codex projection is denied: ${codex.denied_reason}`);
  if (codex.mode !== "api-key" || codex.route !== "bifrost") fail("Codex projection is not an authorized Bifrost API-key route");
  return { ...value, expires_ms: expires };
}


export function selectLokiCodexProjection(value, { desktopId = null } = {}) {
  if (!value || value.schema !== LOKI_PROJECTION_SCHEMA) fail("Loki harness projection schema is invalid");
  if (desktopId && value.desktop_id !== desktopId) fail("Loki projection belongs to another Desktop", { expected: desktopId, actual: value.desktop_id });
  if (value.harness !== "codex") fail("Loki projection is not for Codex");
  if (value.subscription_widened === true) fail("Loki projection widened subscription entitlement");
  const models = Array.isArray(value.models) ? value.models : [];
  const connections = new Map((Array.isArray(value.connections) ? value.connections : []).map((connection) => [connection.id, connection]));
  const model = models.find((candidate) =>
    candidate &&
    candidate.protocol === "openai-responses" &&
    Array.isArray(candidate.capabilities) &&
    candidate.capabilities.includes("chat") &&
    connections.has(candidate.connection_id)
  );
  if (!model) fail("no compatible Codex Responses model in the Loki projection");
  const connection = connections.get(model.connection_id);
  if (connection.subscription_widened === true) fail("Loki connection widened subscription entitlement");
  const envName = connection.credential?.kind === "env" ? connection.credential.env : null;
  if (!envName || !/^[A-Z_][A-Z0-9_]*$/.test(envName)) fail("Loki Codex connection has no safe env reference");
  if (String(connection.base_url || "").startsWith("http:") && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])/.test(connection.base_url)) {
    fail("plain HTTP Codex connection is not an explicitly local endpoint");
  }
  const config = {
    model: model.id,
    model_provider: "fpl-loki",
    model_providers: {
      "fpl-loki": {
        name: connection.provider || "FPL Loki",
        base_url: connection.base_url,
        wire_api: "responses",
        env_key: envName,
        requires_openai_auth: false,
      },
    },
  };
  return {
    status: "ok",
    schema: "fpl.codex.provider-selection@1",
    desktop_id: value.desktop_id,
    catalog_revision: null,
    digest: null,
    expires_at: null,
    provider_id: connection.id,
    provider: connection.provider,
    model: model.id,
    protocol: model.protocol,
    base_url: connection.base_url,
    route: "loki-projection",
    mode: value.mode || "catalog-only",
    context_window: model.context_tokens || 0,
    max_output_tokens: model.max_output_tokens || 0,
    capabilities: model.capabilities || [],
    hardware: model.hardware || null,
    placement: model.placement || null,
    capacity: model.capacity || null,
    credential: { handle: null, kind: "env", env: envName, exportable: false, replayable: false, required_env: envName },
    config,
    env: { CODEX_CONFIG: JSON.stringify(config) },
    source_projection: LOKI_PROJECTION_SCHEMA,
  };
}

export function selectCodexProjection(value, { now = Date.now(), desktopId = null } = {}) {
  if (value?.schema === LOKI_PROJECTION_SCHEMA) return selectLokiCodexProjection(value, { desktopId });
  const projection = verifyProjection(value, { desktopId, now });
  const entries = Array.isArray(projection.harnesses.codex.entries) ? projection.harnesses.codex.entries : [];
  const compatible = entries.filter((entry) =>
    entry &&
    entry.protocol === "openai-responses" &&
    entry.route === "bifrost" &&
    entry.mode === "api-key" &&
    entry.health !== "down" &&
    entry.credential &&
    typeof entry.credential.handle === "string" &&
    entry.credential.handle.startsWith("geode://") &&
    entry.credential.exportable !== true &&
    entry.credential.replayable !== true
  );
  if (!compatible.length) fail("no compatible Codex model in the provider projection");
  const entry = compatible[0];
  const config = {
    model: entry.model,
    model_provider: "fpl-loki",
    model_providers: {
      "fpl-loki": {
        name: entry.provider || entry.provider_id || "FPL Loki",
        base_url: entry.base_url,
        wire_api: "responses",
        env_key: "FPL_LOKI_API_KEY",
        requires_openai_auth: false,
      },
    },
  };
  return {
    status: "ok",
    schema: "fpl.codex.provider-selection@1",
    desktop_id: projection.desktop_id,
    catalog_revision: projection.catalog_revision,
    digest: projection.digest,
    expires_at: projection.expires_at,
    provider_id: entry.provider_id,
    provider: entry.provider,
    model: entry.model,
    protocol: entry.protocol,
    base_url: entry.base_url,
    route: entry.route,
    mode: entry.mode,
    context_window: entry.context_window,
    max_output_tokens: entry.max_output_tokens,
    capabilities: entry.capabilities || [],
    hardware: entry.hardware || null,
    placement: entry.placement || null,
    capacity: entry.capacity || null,
    credential: {
      handle: entry.credential.handle,
      kind: entry.credential.kind,
      exportable: false,
      replayable: false,
      required_env: "FPL_LOKI_API_KEY",
    },
    config,
    env: { CODEX_CONFIG: JSON.stringify(config) },
  };
}

export function readProjection({ file = null, vfs = null, root = null, target = null, desktopId = null, now = Date.now() } = {}) {
  if (file) {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    return selectCodexProjection(value, { now, desktopId });
  }
  if (!vfs || !root || !target) fail("projection needs file or vfs/root/target");
  const result = spawnSync(vfs, ["--root", root, "get", target], {
    encoding: "utf8",
    env: { ...process.env, ...(process.env.FUNGOS_VFS_CAS ? { FUNGOS_VFS_CAS: process.env.FUNGOS_VFS_CAS } : {}) },
    timeout: 30_000,
  });
  if (result.status !== 0) fail("provider projection VFS read failed", { target, stderr: result.stderr });
  const value = JSON.parse(result.stdout);
  return selectCodexProjection(value, { now, desktopId });
}

export function projectionStatus(value, { desktopId = null, now = Date.now() } = {}) {
  try {
    const selected = selectCodexProjection(value, { now, desktopId });
    return { status: "ok", revision: selected.catalog_revision, digest: selected.digest, provider: selected.provider_id, model: selected.model, expires_at: selected.expires_at, source: selected.source_projection || PROJECTION_SCHEMA };
  } catch (error) {
    return { status: "denied", reason: String(error?.message || error) };
  }
}
