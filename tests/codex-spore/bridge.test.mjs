import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const bridge = path.join(root, "tools/codex-spore/codex-acp-bridge.mjs");
const mockAgent = path.join(root, "fixtures/codex-spore/mock-acp-agent.mjs");
const port = 49100 + Math.floor(Math.random() * 500);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "fpl-codex-bridge-test."));
const receipts = path.join(temp, "receipts");
const codexHome = path.join(temp, "codex-home");
let child;
let rpcId = 1;

function wait(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
async function health() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      if (response.ok) return await response.json();
    } catch { /* not up yet */ }
    await wait(100);
  }
  throw new Error("bridge did not become healthy");
}
async function rpc(method, params = {}) {
  const response = await fetch(`http://127.0.0.1:${port}/v1/acp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }),
  });
  const body = await response.json();
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}
function openSse(sessionId) {
  const frames = [];
  const req = http.get(`http://127.0.0.1:${port}/sse?sessionId=${encodeURIComponent(sessionId)}`, (response) => {
    response.setEncoding("utf8");
    response.on("data", (chunk) => {
      for (const part of String(chunk).split("\n\n")) {
        for (const line of part.split("\n")) {
          if (line.startsWith("data:")) {
            try { frames.push(JSON.parse(line.slice(5).trim())); } catch { /* ignore */ }
          }
        }
      }
    });
  });
  req.on("error", () => {});
  return { frames, close: () => req.destroy() };
}

try {
  child = spawn(process.execPath, [bridge, "--agent", mockAgent, "--codex-home", codexHome, "--port", String(port), "--desktop-id", "test", "--receipts", receipts, "--adapter-version", "2.1.1", "--codex-version", "0.159.3", "--model", "mock-codex"], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += String(chunk); });
  const started = await health();
  assert.equal(started.schema, "fpl.codex-acp-bridge.health@1");
  assert.equal(started.desktop_id, "test");

  const init = await rpc("initialize");
  assert.equal(init.agentInfo.name, "mock-codex");
  assert.ok(init.models.includes("mock-codex"));

  const created = await rpc("session/new", { cwd: temp, name: "bridge-test" });
  assert.match(created.sessionId, /^mock-/);
  const id = created.sessionId;
  const list = await rpc("session/list");
  assert.ok(list.sessions.some((session) => session.sessionId === id));

  const events = openSse(id);
  await wait(50);
  const reply = await rpc("session/prompt", { sessionId: id, prompt: [{ type: "text", text: "hello canary" }] });
  assert.equal(reply.stopReason, "end_turn");
  assert.equal(reply.usage.outputTokens, 12);
  await wait(150);
  assert.ok(events.frames.some((frame) => frame.sessionUpdate === "agent_message_chunk"));
  events.close();

  const transcript = await rpc("session/transcript", { sessionId: id, limit: 10 });
  assert.ok(transcript.turns.some((turn) => turn.role === "user" && turn.text.includes("hello canary")));
  assert.ok(transcript.turns.some((turn) => turn.role === "assistant" && turn.text.includes("MOCK_CODEX_REPLY")));

  const status = await rpc("session/status", { sessionId: id });
  assert.equal(status.harness, "codex");
  assert.ok(status.usage.inputTokens >= 30);
  assert.ok(status.usage.outputTokens >= 12);
  assert.ok(status.usage.contextTokens >= 42);

  const denied = await rpc("session/prompt", { sessionId: id, prompt: [{ type: "text", text: "request permission please" }] });
  assert.equal(denied.stopReason, "refusal");
  await wait(100);

  const slow = rpc("session/prompt", { sessionId: id, prompt: [{ type: "text", text: "slow turn" }] });
  await wait(80);
  await rpc("session/cancel", { sessionId: id });
  const cancelled = await slow;
  assert.equal(cancelled.stopReason, "cancelled");
  const paused = await rpc("session/status", { sessionId: id });
  assert.equal(paused.phase, "paused");

  const usageFile = path.join(receipts, "usage.jsonl");
  const rows = fs.readFileSync(usageFile, "utf8").trim().split("\n").map(JSON.parse);
  assert.ok(rows.length >= 3);
  for (const row of rows) {
    assert.equal(row.schema, "fpl.codex.usage.receipt@1");
    assert.equal(row.content, "omitted");
    assert.equal(row.provider, "openai");
    assert.equal(row.harness, "codex");
    assert.ok(!("prompt" in row) && !("response" in row) && !("text" in row));
    assert.ok(!JSON.stringify(row).includes("hello canary"));
    assert.ok(!JSON.stringify(row).includes("MOCK_CODEX_REPLY"));
  }
  console.log(`bridge ok: ${rows.length} usage receipts, lifecycle and permission denial passed`);
} finally {
  try { child?.kill("SIGTERM"); } catch { /* gone */ }
  fs.rmSync(temp, { recursive: true, force: true });
}
