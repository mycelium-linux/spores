#!/usr/bin/env node
/**
 * Project a canonical, Desktop-scoped live-image WIT catalog into Codex MCP
 * configuration.
 *
 * Inputs are operator-owned:
 *   - an explicit Desktop MCP grant (actor, Desktop, image, socket, policy,
 *     allowed tool names)
 *   - the canonical `loamd image exports` result for that image/policy
 *
 * The output is a per-Desktop config fragment. It never edits global Codex
 * config, never grants a tool the grant did not name, and never carries a
 * credential value.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const GRANT_SCHEMA = "fpl.codex.desktop-mcp-grant.v1";
export const PROJECTION_SCHEMA = "fpl.codex.mcp-projection.v1";
const SERVER_NAME = "fpl-codex-live-image";

function fail(message, detail = {}) { const error = new Error(message); error.detail = detail; throw error; }
function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}
function assertNoSecretFields(value, at = "$") {
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    if (/^(authorization|access_token|refresh_token|id_token|api_key|secret|password|bearer_token|token)$/i.test(key)) {
      fail("MCP grant or projection contains a credential field", { at: `${at}.${key}` });
    }
    assertNoSecretFields(child, `${at}.${key}`);
  }
}
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { fail("file is not JSON", { file }); }
}

export function buildMcpProjection({ grant, exports, now = new Date().toISOString() } = {}) {
  if (!grant || grant.schema !== GRANT_SCHEMA) fail("Desktop MCP grant schema is invalid");
  if (!exports || exports.ok !== true || !exports.data) fail("canonical image exports result is invalid");
  assertNoSecretFields(grant);
  if (!grant.desktop_id || !grant.principal?.actor || !grant.desktop) fail("grant needs desktop_id, principal.actor, and desktop");
  if (!Array.isArray(grant.allowed_tools) || grant.allowed_tools.length === 0) fail("grant must explicitly list allowed_tools");
  if (!grant.image_id || !grant.image_socket || !grant.policy || !grant.loam_mcp) fail("grant needs image_id, image_socket, policy, and loam_mcp");
  for (const [name, value] of Object.entries({ image_socket: grant.image_socket, policy: grant.policy, loam_mcp: grant.loam_mcp })) {
    if (!path.isAbsolute(String(value))) fail(`${name} must be an absolute path`);
  }
  const catalog = Array.isArray(exports.data.interface_catalog) ? exports.data.interface_catalog : [];
  if (!catalog.length) fail("canonical WIT projection contains no tools");
  const allowed = new Set(grant.allowed_tools);
  const tools = [];
  for (const tool of catalog) {
    if (!tool?.name || !tool?.inputSchema) fail("WIT projection tool is missing name or inputSchema");
    if (!allowed.has(tool.name)) fail("WIT projection contains a tool outside the Desktop grant", { tool: tool.name });
    if (tool.annotations?.readOnlyHint !== true) fail("Codex MCP projection only admits read-only live-image tools", { tool: tool.name });
    tools.push({
      name: tool.name,
      description: tool.description || "",
      inputSchema: tool.inputSchema,
      outputSchema: tool.outputSchema || null,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: tool.annotations?.idempotentHint === true,
        openWorldHint: false,
      },
    });
  }
  if (tools.length !== allowed.size) fail("one or more granted tools are absent from the canonical WIT projection", { granted: [...allowed], projected: tools.map((tool) => tool.name) });
  const catalogDigest = exports.data.catalog_digest || `sha256:${crypto.createHash("sha256").update(canonicalJson(tools)).digest("hex")}`;
  const args = [
    "--image-socket", grant.image_socket,
    "--image", String(grant.image_id),
    "--policy", grant.policy,
    "--actor", grant.principal.actor,
    "--desktop", grant.desktop,
  ];
  const server = {
    command: grant.loam_mcp,
    args,
    enabled_tools: tools.map((tool) => tool.name),
    disabled_tools: [],
    startup_timeout_sec: Number(grant.startup_timeout_sec || 15),
    tool_timeout_sec: Number(grant.tool_timeout_sec || 60),
  };
  const body = {
    schema: PROJECTION_SCHEMA,
    desktop_id: grant.desktop_id,
    principal: { actor: grant.principal.actor },
    desktop: grant.desktop,
    image_id: String(grant.image_id),
    catalog_digest: catalogDigest,
    generated_at: now,
    grant_digest: `sha256:${crypto.createHash("sha256").update(canonicalJson(grant)).digest("hex")}`,
    tools,
    server,
    config: { mcp_servers: { [SERVER_NAME]: server } },
  };
  return { ...body, digest: `sha256:${crypto.createHash("sha256").update(canonicalJson(body)).digest("hex")}` };
}

export function verifyMcpProjection(value, { desktopId = null, now = Date.now() } = {}) {
  if (!value || value.schema !== PROJECTION_SCHEMA) fail("Codex MCP projection schema is invalid");
  if (desktopId && value.desktop_id !== desktopId) fail("Codex MCP projection belongs to another Desktop");
  const { digest, ...body } = value;
  const actual = `sha256:${crypto.createHash("sha256").update(canonicalJson(body)).digest("hex")}`;
  if (!digest || digest !== actual) fail("Codex MCP projection digest mismatch");
  if (!Array.isArray(value.tools) || value.tools.length === 0) fail("Codex MCP projection contains no tools");
  if (value.server?.enabled_tools?.length !== value.tools.length) fail("Codex MCP projection enabled_tools does not match its catalog");
  return value;
}

function take(args, name, fallback = null) {
  const index = args.indexOf(name);
  if (index === -1) return fallback;
  if (index + 1 >= args.length) fail(`${name} needs a value`);
  const value = args[index + 1];
  args.splice(index, 2);
  return value;
}

export function main(argv = process.argv.slice(2)) {
  const args = [...argv];
  const command = args.shift();
  if (command !== "project" && command !== "verify") fail("usage: mcp-projection.mjs project|verify --grant FILE --exports FILE [--output FILE]");
  const grantFile = take(args, "--grant");
  const exportsFile = take(args, "--exports");
  const output = take(args, "--output");
  if (command === "project") {
    if (!grantFile || !exportsFile) fail("project needs --grant and --exports");
    const grant = readJson(grantFile);
    const exports = readJson(exportsFile);
    const projection = buildMcpProjection({ grant, exports });
    if (output) fs.writeFileSync(output, `${JSON.stringify(projection, null, 2)}\n`, { mode: 0o600 });
    else process.stdout.write(`${JSON.stringify(projection, null, 2)}\n`);
    return projection;
  }
  if (!grantFile) fail("verify needs --grant");
  const grant = readJson(grantFile);
  const value = readJson(output || grantFile);
  return verifyMcpProjection(value, { desktopId: grant.desktop_id });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try { main(); } catch (error) {
    process.stderr.write(`${JSON.stringify({ error: error.message, detail: error.detail || null }, null, 2)}\n`);
    process.exit(1);
  }
}
