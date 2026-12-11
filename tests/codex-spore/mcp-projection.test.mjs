import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildMcpProjection,
  GRANT_SCHEMA,
  verifyMcpProjection,
} from "../../tools/codex-spore/mcp-projection.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const exportsFixture = JSON.parse(fs.readFileSync(path.join(root, "fixtures/codex-spore/loamd-image-exports.json"), "utf8"));

function grant(overrides = {}) {
  return {
    schema: GRANT_SCHEMA,
    desktop_id: "alpha",
    principal: { actor: "avery@fpl.dev" },
    desktop: "fpl",
    image_id: "b",
    image_socket: "/tmp/disposable/loamd.sock",
    policy: "/tmp/disposable/policy.json",
    loam_mcp: "/home/ajmwagar/work/loam-wit-mcp-1207/target/debug/loam-mcp",
    allowed_tools: ["demo_vfs_shot_shot_0_1_0_take"],
    startup_timeout_sec: 15,
    tool_timeout_sec: 60,
    ...overrides,
  };
}

test("canonical WIT tools become scoped Codex MCP config", () => {
  const projection = buildMcpProjection({ grant: grant(), exports: exportsFixture });
  assert.equal(projection.schema, "fpl.codex.mcp-projection.v1");
  assert.equal(projection.desktop_id, "alpha");
  assert.equal(projection.principal.actor, "avery@fpl.dev");
  assert.equal(projection.tools.length, 1);
  assert.equal(projection.tools[0].name, "demo_vfs_shot_shot_0_1_0_take");
  const server = projection.config.mcp_servers["fpl-codex-live-image"];
  assert.equal(server.command, grant().loam_mcp);
  assert.deepEqual(server.args, [
    "--image-socket", "/tmp/disposable/loamd.sock",
    "--image", "b",
    "--policy", "/tmp/disposable/policy.json",
    "--actor", "avery@fpl.dev",
    "--desktop", "fpl",
  ]);
  assert.deepEqual(server.enabled_tools, ["demo_vfs_shot_shot_0_1_0_take"]);
  assert.deepEqual(server.disabled_tools, []);
  assert.match(projection.digest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(verifyMcpProjection(projection, { desktopId: "alpha" }).digest, projection.digest);
  assert.ok(!JSON.stringify(projection).includes("api_key"));
});

test("tools outside the Desktop grant are refused", () => {
  assert.throws(() => buildMcpProjection({ grant: grant({ allowed_tools: ["some_other_tool"] }), exports: exportsFixture }), /outside the Desktop grant|granted tools are absent/);
  assert.throws(() => buildMcpProjection({ grant: grant({ allowed_tools: [] }), exports: exportsFixture }), /explicitly list allowed_tools/);
});

test("non-read-only tools and credential fields are refused", () => {
  const writable = structuredClone(exportsFixture);
  writable.data.interface_catalog[0].annotations.readOnlyHint = false;
  assert.throws(() => buildMcpProjection({ grant: grant(), exports: writable }), /read-only/);
  assert.throws(() => buildMcpProjection({ grant: grant({ token: "secret" }), exports: exportsFixture }), /credential field/);
});

test("projection digest detects tampering and another Desktop", () => {
  const projection = buildMcpProjection({ grant: grant(), exports: exportsFixture });
  const tampered = structuredClone(projection);
  tampered.server.args.push("--extra");
  assert.throws(() => verifyMcpProjection(tampered, { desktopId: "alpha" }), /digest mismatch/);
  assert.throws(() => verifyMcpProjection(projection, { desktopId: "beta" }), /another Desktop/);
});
test("bridge loads the Codex MCP projection and reports the scoped catalog", async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "fpl-codex-mcp-bridge."));
  const projectionFile = path.join(temp, "mcp.json");
  const projection = buildMcpProjection({ grant: grant(), exports: exportsFixture });
  fs.writeFileSync(projectionFile, `${JSON.stringify(projection, null, 2)}\n`);
  const port = 49800 + Math.floor(Math.random() * 100);
  const child = spawn(process.execPath, [
    path.join(root, "tools/codex-spore/codex-acp-bridge.mjs"),
    "--agent", path.join(root, "fixtures/codex-spore/mock-acp-agent.mjs"),
    "--codex-home", path.join(temp, "codex-home"),
    "--port", String(port),
    "--desktop-id", "alpha",
    "--mcp-projection", projectionFile,
  ], { stdio: ["ignore", "pipe", "pipe"] });
  try {
    let health = null;
    for (let i = 0; i < 100; i += 1) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/health`);
        if (response.ok) { health = await response.json(); break; }
      } catch { /* not up */ }
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    assert.ok(health, "bridge did not start");
    assert.equal(health.mcp.status, "ok");
    assert.deepEqual(health.mcp.tools, ["demo_vfs_shot_shot_0_1_0_take"]);
    assert.equal(health.mcp.catalog_digest, "sha256:85b01dd37543ed33bc9e4e14304b0c6aae7bcc83d55a84acf7686e8ea4b5093b");
  } finally {
    try { child.kill("SIGTERM"); } catch { /* gone */ }
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
