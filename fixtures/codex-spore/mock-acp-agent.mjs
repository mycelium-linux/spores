#!/usr/bin/env node
/**
 * Minimal ACP agent fixture for bridge tests. It is not a Codex replacement:
 * it only exercises framing, session lifecycle, update streaming, permission
 * denial, and usage receipts without any provider account or credential.
 */
import readline from "node:readline";

const sessions = new Map();
let nextId = 1;
let nextRequest = 900;
const pending = new Map();

function send(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}
function notify(method, params) {
  send({ jsonrpc: "2.0", method, params });
}
function update(sessionId, value) {
  notify("session/update", { sessionId, update: value });
}
function respond(id, result) {
  send({ jsonrpc: "2.0", id, result });
}
function request(method, params) {
  const id = nextRequest++;
  return new Promise((resolve) => {
    pending.set(String(id), resolve);
    send({ jsonrpc: "2.0", id, method, params });
  });
}
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function prompt(params) {
  const sessionId = String(params.sessionId || "");
  const text = Array.isArray(params.prompt)
    ? params.prompt.filter((part) => part?.type === "text").map((part) => part.text).join("\n")
    : "";
  const session = sessions.get(sessionId);
  if (!session) throw new Error("unknown session");
  update(sessionId, { sessionUpdate: "user_message_chunk", content: { type: "text", text } });
  if (/permission/i.test(text)) {
    const outcome = await request("session/request_permission", {
      sessionId,
      toolCall: { toolCallId: "mock-tool-1", title: "mock write", kind: "edit", status: "pending" },
      options: [
        { optionId: "allow-once", name: "Allow once", kind: "allow_once" },
        { optionId: "reject-once", name: "Reject", kind: "reject_once" },
      ],
    });
    session.permission = outcome?.outcome || null;
    update(sessionId, { sessionUpdate: "tool_call", toolCallId: "mock-tool-1", title: "mock write", kind: "edit", status: outcome?.outcome?.optionId === "allow-once" ? "running" : "failed" });
    if (outcome?.outcome?.optionId !== "allow-once") {
      return { stopReason: "refusal", usage: { totalTokens: 7, inputTokens: 5, outputTokens: 2 } };
    }
  }
  if (/slow/i.test(text)) {
    const until = Date.now() + 2000;
    while (!session.cancelled && Date.now() < until) await sleep(10);
    if (session.cancelled) {
      session.updatedAt = new Date().toISOString();
      return { stopReason: "cancelled", usage: { totalTokens: 0, inputTokens: 0, outputTokens: 0 } };
    }
  }
  const reply = `MOCK_CODEX_REPLY:${text.slice(0, 80)}`;
  for (const chunk of [reply.slice(0, 8), reply.slice(8)]) {
    update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: chunk } });
    await sleep(5);
  }
  update(sessionId, { sessionUpdate: "usage_update", used: 42, size: 200000, cost: { amount: 0.00042, currency: "USD" } });
  session.updatedAt = new Date().toISOString();
  session.turns.push({ role: "user", text, atMs: Date.now() }, { role: "assistant", text: reply, atMs: Date.now() });
  return { stopReason: "end_turn", usage: { totalTokens: 42, inputTokens: 30, outputTokens: 12, cachedReadTokens: 4 } };
}

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", async (line) => {
  if (!line.trim()) return;
  let frame;
  try { frame = JSON.parse(line); } catch { return; }
  if (frame.id !== undefined && frame.result !== undefined && pending.has(String(frame.id))) {
    const resolve = pending.get(String(frame.id));
    pending.delete(String(frame.id));
    resolve(frame.result);
    return;
  }
  if (!frame.method) return;
  try {
    if (frame.method === "initialize") {
      respond(frame.id, {
        protocolVersion: 1,
        agentInfo: { name: "mock-codex", title: "Mock Codex ACP", version: "test" },
        agentCapabilities: { loadSession: true, sessionCapabilities: { list: {}, delete: {} } },
        authMethods: [],
        models: ["mock-codex-1"],
      });
      return;
    }
    if (frame.method === "session/list") {
      respond(frame.id, { sessions: [...sessions.values()].map((session) => ({ sessionId: session.id, cwd: session.cwd, title: session.title, updatedAt: session.updatedAt })) });
      return;
    }
    if (frame.method === "session/new") {
      const id = `mock-${nextId++}`;
      const session = { id, cwd: String(frame.params?.cwd || process.cwd()), title: `Mock ${id}`, updatedAt: new Date().toISOString(), turns: [], permission: null, cancelled: false };
      sessions.set(id, session);
      respond(frame.id, { sessionId: id, modes: { currentModeId: "agent", availableModes: [{ id: "agent", name: "Agent" }] } });
      return;
    }
    if (frame.method === "session/prompt") {
      const result = await prompt(frame.params || {});
      respond(frame.id, result);
      return;
    }
    if (frame.method === "session/cancel") {
      const session = sessions.get(String(frame.params?.sessionId || ""));
      if (session) session.cancelled = true;
      respond(frame.id, {});
      return;
    }
    if (frame.method === "session/load" || frame.method === "session/resume") {
      const id = String(frame.params?.sessionId || "");
      if (!sessions.has(id)) {
        sessions.set(id, { id, cwd: String(frame.params?.cwd || process.cwd()), title: `Loaded ${id}`, updatedAt: new Date().toISOString(), turns: [], permission: null, cancelled: false });
      }
      respond(frame.id, {});
      return;
    }
    if (frame.method === "session/set_model" || frame.method === "session/set_mode") {
      respond(frame.id, {});
      return;
    }
    send({ jsonrpc: "2.0", id: frame.id, error: { code: -32601, message: `mock has no method ${frame.method}` } });
  } catch (error) {
    send({ jsonrpc: "2.0", id: frame.id, error: { code: -32000, message: String(error?.message || error) } });
  }
});
process.on("SIGTERM", () => process.exit(0));
