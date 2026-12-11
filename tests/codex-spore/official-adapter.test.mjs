import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const bridge = path.join(root, "tools/codex-spore/codex-acp-bridge.mjs");
const official = process.env.FPL_CODEX_ACP || "/home/ajmwagar/.cache/agora-tmp-relocated/20261208/sqs/opt/acp/node_modules/.bin/codex-acp";
if (!fs.existsSync(official)) {
  console.log("official adapter test skipped: FPL_CODEX_ACP not installed");
  process.exit(0);
}
const port = 49600 + Math.floor(Math.random() * 300);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "fpl-codex-official-test."));
let child;
function wait(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
async function rpc(method, params = {}) {
  const response = await fetch(`http://127.0.0.1:${port}/v1/acp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await response.json();
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}
try {
  child = spawn(process.execPath, [bridge, "--agent", official, "--codex-home", path.join(temp, "codex-home"), "--port", String(port), "--desktop-id", "official", "--receipts", path.join(temp, "receipts"), "--model", "codex"], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += String(chunk); });
  let ready = false;
  for (let i = 0; i < 150; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      if (response.ok) { ready = true; break; }
    } catch { /* not up */ }
    await wait(100);
  }
  assert.ok(ready, `bridge did not start: ${stderr.slice(-2000)}`);
  const init = await rpc("initialize");
  assert.ok(init.agentInfo, "official adapter returned agentInfo");
  assert.ok(init.agentCapabilities, "official adapter returned capabilities");
  assert.ok(init.agentInfo.name, "official adapter named itself");
  const list = await rpc("session/list");
  assert.ok(Array.isArray(list.sessions), "official adapter answered session/list");
  console.log(`official adapter ok: ${init.agentInfo.name} ${init.agentInfo.version || ""}, ${list.sessions.length} existing sessions, no login attempted`);
} finally {
  try { child?.kill("SIGTERM"); } catch { /* gone */ }
  fs.rmSync(temp, { recursive: true, force: true });
}
