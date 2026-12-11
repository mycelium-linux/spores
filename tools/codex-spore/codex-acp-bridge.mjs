#!/usr/bin/env node
/**
 * Loopback transport supervisor for the official Codex ACP adapter.
 *
 * This process does not implement Codex turns. It launches the pinned official
 * `codex-acp` (which starts the official app-server), forwards ACP requests, and
 * projects the bounded session/status/transcript surface the canonical
 * mycelium:acp-agents Spore already consumes.
 *
 * No provider token is read, copied, or logged. The adapter is given one
 * Desktop-scoped CODEX_HOME. Client permission requests are denied by default.
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { readProjection } from "./provider-projection.mjs";
import { verifyMcpProjection } from "./mcp-projection.mjs";

const MAX_FRAME = 4 * 1024 * 1024;
const MAX_TRANSCRIPT = 500;
const KEEPALIVE_MS = 15_000;
const PROMPT_TIMEOUT_MS = 30 * 60 * 1000;

function fail(message, detail = {}) {
  const error = new Error(message);
  error.detail = detail;
  throw error;
}
function take(args, name, fallback = null) {
  const index = args.indexOf(name);
  if (index === -1) return fallback;
  if (index + 1 >= args.length) fail(`${name} needs a value`);
  const value = args[index + 1];
  args.splice(index, 2);
  return value;
}
function flag(args, name) {
  const index = args.indexOf(name);
  if (index === -1) return false;
  args.splice(index, 1);
  return true;
}
function now() { return Date.now(); }
function iso(value) { return value ? new Date(value).toISOString() : null; }
function numeric(value) { return Number.isFinite(Number(value)) ? Number(value) : 0; }
function boundedText(value, limit = 6000) {
  const text = String(value ?? "");
  return text.length > limit ? text.slice(0, limit) : text;
}
function textFromContent(content) {
  if (!content) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => part?.text || part?.content?.text || "").join("");
  }
  return String(content.text || content.content?.text || "");
}
function promptText(prompt) {
  if (typeof prompt === "string") return prompt;
  if (!Array.isArray(prompt)) return "";
  return prompt
    .filter((part) => part?.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n");
}
function parseTime(value) {
  if (!value) return 0;
  const parsed = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}
function readJsonOrNull(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}
function appendUsage(receiptDir, record) {
  if (!receiptDir) return;
  fs.mkdirSync(receiptDir, { recursive: true, mode: 0o700 });
  const file = path.join(receiptDir, "usage.jsonl");
  fs.appendFileSync(file, `${JSON.stringify(record)}\n`, { mode: 0o600 });
}

const args = process.argv.slice(2);
if (!args.length || flag(args, "--help")) {
  process.stdout.write("usage: codex-acp-bridge.mjs --agent PATH --codex-home DIR [--host 127.0.0.1] [--port 47824] [--desktop-id ID] [--receipts DIR] [--model NAME] [--adapter-version X] [--codex-version X]\n");
  process.exit(0);
}
const agentPath = take(args, "--agent", process.env.FPL_CODEX_ACP || null);
if (!agentPath) fail("--agent (official codex-acp path) is required");
const host = take(args, "--host", "127.0.0.1");
if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") fail("Codex ACP bridge must bind loopback only");
const port = Number(take(args, "--port", "47824"));
const desktopId = take(args, "--desktop-id", "unknown");
const codexHome = take(args, "--codex-home", path.join(os.homedir(), ".codex"));
const receiptDir = take(args, "--receipts", null);
const modelHint = take(args, "--model", process.env.CODEX_SPORE_MODEL || "codex");
const adapterVersion = take(args, "--adapter-version", "unknown");
const codexVersion = take(args, "--codex-version", "unknown");
const permissionPolicy = take(args, "--permission-policy", process.env.FPL_CODEX_PERMISSION_POLICY || "deny");
const childExtraEnv = take(args, "--child-env-json", "{}");
let extraEnv = {};
try { extraEnv = JSON.parse(childExtraEnv); } catch { fail("--child-env-json must be JSON"); }
const projectionFile = take(args, "--projection", process.env.FPL_CODEX_PROVIDER_PROJECTION || null);
const projectionVfs = take(args, "--projection-vfs", process.env.FPL_CODEX_PROJECTION_VFS || null);
const projectionRoot = take(args, "--projection-vfs-root", process.env.FPL_CODEX_PROJECTION_ROOT || null);
const projectionTarget = take(args, "--projection-target", process.env.FPL_CODEX_PROJECTION_TARGET || null);
const projectionDesktopId = take(args, "--projection-desktop-id", desktopId);
const projectionRefreshMs = Number(take(args, "--projection-refresh-ms", process.env.FPL_CODEX_PROJECTION_REFRESH_MS || "1000"));
const projectionAutoRestart = flag(args, "--projection-auto-restart");
const mcpProjectionFile = take(args, "--mcp-projection", process.env.FPL_CODEX_MCP_PROJECTION || null);
const hasProjection = Boolean(projectionFile || (projectionVfs && projectionRoot && projectionTarget));
if (args.length) fail(`unknown arguments: ${args.join(" ")}`);

fs.mkdirSync(codexHome, { recursive: true, mode: 0o700 });

const state = {
  sessions: new Map(),
  subscribers: new Map(),
  pending: new Map(),
  nextId: 100_000,
  initialized: null,
  initPromise: null,
  child: null,
  stopping: false,
  restarting: false,
  projection: null,
  projectionError: null,
  projectionDigest: null,
  childConfigDigest: null,
  childExtraEnv: null,
  mcpProjection: null,
  mcpError: null,
};

function loadMcpProjection() {
  if (!mcpProjectionFile) return null;
  try {
    const value = verifyMcpProjection(JSON.parse(fs.readFileSync(mcpProjectionFile, "utf8")), { desktopId });
    state.mcpProjection = value;
    state.mcpError = null;
    return value;
  } catch (error) {
    state.mcpProjection = null;
    state.mcpError = String(error?.message || error);
    return null;
  }
}

function mcpConfig(mcp) {
  if (!mcp) return null;
  return mcp.config?.mcp_servers ? { mcp_servers: mcp.config.mcp_servers } : null;
}

function configDigest(selected) {
  if (!selected) return null;
  return crypto.createHash("sha256").update(JSON.stringify(selected.config || {})).digest("hex");
}

function loadProjection() {
  if (!hasProjection) return null;
  try {
    const selected = readProjection({
      file: projectionFile,
      vfs: projectionVfs,
      root: projectionRoot,
      target: projectionTarget,
      desktopId: projectionDesktopId,
    });
    state.projection = selected;
    state.projectionError = null;
    state.projectionDigest = selected.digest;
    return selected;
  } catch (error) {
    state.projection = null;
    state.projectionError = String(error?.message || error);
    state.projectionDigest = null;
    return null;
  }
}

function refreshProjection() {
  if (!hasProjection) return false;
  const previous = state.projectionDigest;
  const selected = loadProjection();
  const next = selected?.digest || null;
  const changed = previous !== next;
  if (changed) {
    process.stderr.write(`codex-acp-bridge: provider projection ${next ? `updated ${next}` : `denied: ${state.projectionError}`}\n`);
    if (projectionAutoRestart && state.child && state.pending.size === 0 && state.childConfigDigest !== configDigest(selected)) {
      restartChild();
    }
  }
  return changed;
}

function projectionGuard() {
  if (!hasProjection) return null;
  if (!state.projection) throw new Error(`provider projection denied: ${state.projectionError || "unavailable"}`);
  return state.projection;
}

function sessionState(id) {
  let session = state.sessions.get(id);
  if (!session) {
    session = {
      id,
      title: id,
      cwd: null,
      model: modelHint,
      phase: "idle",
      goal: null,
      usage: {
        contextTokens: 0,
        contextWindow: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
        turns: 0,
        toolCalls: 0,
        toolErrors: 0,
        modelTimeMs: 0,
        costUsd: 0,
      },
      revision: 0,
      startedAtMs: now(),
      updatedAtMs: now(),
      assistantText: "",
      pendingPromptAt: 0,
      turns: [],
      activities: [],
      seenUsage: new Set(),
    };
    state.sessions.set(id, session);
  }
  return session;
}
function touch(session) {
  session.revision += 1;
  session.updatedAtMs = now();
}
function addTurn(session, role, text, atMs = now()) {
  const clean = boundedText(text, 12_000);
  if (!clean.trim()) return;
  session.turns.push({ role, text: clean, atMs });
  if (session.turns.length > MAX_TRANSCRIPT * 2) session.turns.splice(0, session.turns.length - MAX_TRANSCRIPT * 2);
  touch(session);
}
function publicSession(session) {
  return {
    sessionId: session.id,
    id: session.id,
    title: session.title || session.id,
    cwd: session.cwd || "/",
    workspace: session.cwd || "/",
    model: session.model || modelHint,
    phase: session.phase,
    goal: session.goal,
    usage: session.usage,
    revision: session.revision,
    startedAtMs: session.startedAtMs,
    updatedAtMs: session.updatedAtMs,
    device: "codex-acp",
    owner: null,
    parent: null,
  };
}
function status(session) {
  return {
    agentId: session.id,
    id: session.id,
    harness: "codex",
    title: session.title || session.id,
    workspace: session.cwd || "/",
    model: session.model || modelHint,
    device: "codex-acp",
    owner: null,
    parent: null,
    phase: session.phase,
    goal: session.goal,
    usage: session.usage,
    revision: session.revision,
    startedAtMs: session.startedAtMs,
    updatedAtMs: session.updatedAtMs,
    lastTurn: session.turns.length ? session.turns[session.turns.length - 1] : null,
    terminal: ["finished", "failed", "paused"].includes(session.phase),
  };
}

function writeChild(frame) {
  const bytes = Buffer.from(`${JSON.stringify(frame)}\n`, "utf8");
  if (bytes.length > MAX_FRAME) fail("ACP frame exceeds limit");
  state.child.stdin.write(bytes);
}
function childRpc(method, params, timeoutMs = PROMPT_TIMEOUT_MS) {
  if (!state.child) return Promise.reject(new Error("adapter is not running"));
  const id = state.nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      state.pending.delete(String(id));
      reject(new Error(`adapter request timed out: ${method}`));
    }, timeoutMs);
    timer.unref?.();
    state.pending.set(String(id), { resolve, reject, timer, method });
    try { writeChild({ jsonrpc: "2.0", id, method, params: params || {} }); }
    catch (error) { clearTimeout(timer); state.pending.delete(String(id)); reject(error); }
  });
}
function sendAgentResponse(id, result) { writeChild({ jsonrpc: "2.0", id, result }); }
function sendAgentError(id, code, message) { writeChild({ jsonrpc: "2.0", id, error: { code, message } }); }

function denyPermission(params) {
  const options = Array.isArray(params?.options) ? params.options : [];
  const reject = options.find((option) => String(option?.kind || "").startsWith("reject"));
  if (permissionPolicy === "allow-once") {
    const allow = options.find((option) => option?.kind === "allow_once") || options.find((option) => String(option?.kind || "").startsWith("allow"));
    if (allow) return { outcome: { outcome: "selected", optionId: allow.optionId } };
  }
  if (reject) return { outcome: { outcome: "selected", optionId: reject.optionId } };
  return { outcome: { outcome: "cancelled" } };
}

function handleAgentRequest(frame) {
  const method = frame.method;
  if (method === "session/request_permission") {
    sendAgentResponse(frame.id, denyPermission(frame.params));
    return;
  }
  // The bridge deliberately advertises no filesystem, terminal, or elicitation
  // client capabilities. If an adapter asks anyway, answer with a bounded error.
  sendAgentError(frame.id, -32601, `client capability not available: ${String(method || "unknown")}`);
}

function broadcast(sessionId, update) {
  const rows = state.subscribers.get(sessionId);
  if (!rows) return;
  const line = `data: ${JSON.stringify(update)}\n\n`;
  for (const response of rows) {
    try { response.write(line); } catch { rows.delete(response); }
  }
}

function trackUpdate(sessionId, update) {
  const session = sessionState(sessionId);
  const kind = update?.sessionUpdate;
  if (kind === "agent_message_chunk") {
    session.assistantText += textFromContent(update.content);
  } else if (kind === "agent_thought_chunk") {
    // Reasoning is kept out of the transcript, but streamed to a live surface.
  } else if (kind === "tool_call") {
    session.usage.toolCalls += 1;
    session.activities.push({
      kind: "agent",
      label: String(update.title || update.toolCallId || "tool"),
      detail: boundedText(update.kind || update.status || "", 240),
      status: update.status === "failed" ? "failed" : "running",
      startedAtMs: now(),
      finishedAtMs: null,
    });
    if (session.activities.length > 100) session.activities.splice(0, session.activities.length - 100);
  } else if (kind === "tool_call_update") {
    const activity = session.activities.find((row) => row.label === String(update.title || ""));
    if (activity) {
      activity.status = update.status === "failed" ? "failed" : update.status === "completed" ? "ok" : activity.status;
      if (update.status === "failed") session.usage.toolErrors += 1;
      if (["completed", "failed", "cancelled"].includes(update.status)) activity.finishedAtMs = now();
    }
  } else if (kind === "usage_update") {
    session.usage.contextTokens = numeric(update.used);
    session.usage.contextWindow = numeric(update.size);
    if (update.cost?.amount !== undefined) session.usage.costUsd = numeric(update.cost.amount);
  } else if (kind === "session_info_update") {
    if (typeof update.title === "string") session.title = update.title;
  } else if (kind === "current_mode_update") {
    if (typeof update.currentModeId === "string") session.model = update.currentModeId;
  }
  session.phase = session.phase === "idle" && kind ? "working" : session.phase;
  touch(session);
  broadcast(sessionId, update);
}

function handleChildLine(line) {
  if (!line.trim()) return;
  let frame;
  try { frame = JSON.parse(line); } catch {
    process.stderr.write("codex-acp-bridge: non-JSON adapter output ignored\n");
    return;
  }
  if (frame.id !== undefined && (frame.result !== undefined || frame.error !== undefined) && frame.method === undefined) {
    const pending = state.pending.get(String(frame.id));
    if (pending) {
      state.pending.delete(String(frame.id));
      clearTimeout(pending.timer);
      if (frame.error) pending.reject(new Error(String(frame.error.message || "adapter error")));
      else pending.resolve(frame.result || {});
      return;
    }
  }
  if (frame.method && frame.id !== undefined) {
    handleAgentRequest(frame);
    return;
  }
  if (frame.method === "session/update") {
    const params = frame.params || {};
    trackUpdate(String(params.sessionId || ""), params.update || {});
    return;
  }
  // Other official adapter notifications are retained only as bounded activity.
  if (frame.method) {
    const sessionId = frame.params?.sessionId;
    if (sessionId) broadcast(String(sessionId), { sessionUpdate: "adapter_notification", method: frame.method });
  }
}

async function ensureInit() {
  if (state.initialized) return state.initialized;
  if (state.initPromise) return state.initPromise;
  state.initPromise = childRpc("initialize", {
    protocolVersion: 1,
    clientCapabilities: {
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false,
      auth: { terminal: false },
    },
    clientInfo: { name: "fpl.codex", title: "Codex Spore", version: "0.1.0" },
  }, 30_000).then((value) => {
    state.initialized = value || {};
    return state.initialized;
  }).finally(() => { state.initPromise = null; });
  return state.initPromise;
}

function usageReceipt(session, response) {
  const usage = response?.usage || {};
  const total = numeric(usage.totalTokens);
  const input = numeric(usage.inputTokens);
  const output = numeric(usage.outputTokens);
  const cacheRead = numeric(usage.cachedReadTokens);
  const cacheCreation = numeric(usage.cachedWriteTokens);
  const thought = numeric(usage.thoughtTokens);
  const record = {
    schema: "fpl.codex.usage.receipt@1",
    provider: "openai",
    harness: "codex",
    adapter: { name: "@agentclientprotocol/codex-acp", version: adapterVersion, codex_version: codexVersion },
    desktop_id: desktopId,
    session_id: session.id,
    model: session.model || modelHint,
    route: "official-codex-acp",
    at: new Date().toISOString(),
    tokens: { total, input, output, cache_read: cacheRead, cache_creation: cacheCreation, thought },
    cost_usd: session.usage.costUsd,
    stop_reason: response?.stopReason || "unknown",
    content: "omitted",
  };
  appendUsage(receiptDir, record);
  return record;
}

async function officialList(params) {
  try {
    const result = await childRpc("session/list", {
      cwd: typeof params?.cwd === "string" ? params.cwd : null,
      cursor: typeof params?.cursor === "string" ? params.cursor : null,
    }, 30_000);
    return Array.isArray(result?.sessions) ? result.sessions : [];
  } catch {
    return [...state.sessions.values()].map(publicSession);
  }
}

function mapOfficialSession(row) {
  const id = String(row.sessionId || row.id || "");
  const session = sessionState(id);
  session.cwd = session.cwd || row.cwd || null;
  session.title = row.title || session.title || id;
  session.updatedAtMs = parseTime(row.updatedAt) || session.updatedAtMs;
  return publicSession(session);
}

async function rpc(method, params) {
  const p = params || {};
  if (method === "initialize") {
    const result = await ensureInit();
    return { ...result, models: [...new Set([modelHint, ...(Array.isArray(result.models) ? result.models : [])].filter(Boolean))] };
  }
  if (method === "session/list") {
    await ensureInit();
    const sessions = (await officialList(p)).map(mapOfficialSession);
    return { sessions };
  }
  if (method === "session/new") {
    projectionGuard();
    await ensureInit();
    const cwd = typeof p.cwd === "string" && path.isAbsolute(p.cwd) ? p.cwd : process.cwd();
    const create = { cwd, mcpServers: [] };
    if (Array.isArray(p.additionalDirectories)) create.additionalDirectories = p.additionalDirectories.filter((value) => typeof value === "string" && path.isAbsolute(value));
    const result = await childRpc("session/new", create, 120_000);
    const id = String(result?.sessionId || "");
    if (!id) throw new Error("session/new returned no sessionId");
    const session = sessionState(id);
    session.cwd = cwd;
    session.title = String(p.title || p.name || id);
    session.model = String(p.model || modelHint);
    session.startedAtMs = now();
    session.phase = "idle";
    touch(session);
    if (p.model && result?.modes) {
      try { await childRpc("session/set_model", { sessionId: id, modelId: String(p.model) }, 30_000); } catch { /* adapter may not support it */ }
    }
    return { ...result, sessionId: id };
  }
  if (method === "session/load" || method === "session/resume") {
    await ensureInit();
    const id = String(p.sessionId || "");
    const load = { sessionId: id, cwd: typeof p.cwd === "string" ? p.cwd : undefined, mcpServers: [] };
    const result = await childRpc(method, load, 120_000);
    const session = sessionState(id);
    session.cwd = session.cwd || p.cwd || null;
    session.phase = "idle";
    touch(session);
    return result || {};
  }
  if (method === "session/prompt") {
    projectionGuard();
    await ensureInit();
    const id = String(p.sessionId || "");
    if (!id) throw new Error("sessionId is required");
    const text = promptText(p.prompt);
    if (!text.trim()) throw new Error("text prompt is required");
    const session = sessionState(id);
    session.phase = "working";
    session.pendingPromptAt = now();
    session.assistantText = "";
    addTurn(session, "user", text, session.pendingPromptAt);
    if (!session.goal) session.goal = { text: text.trim().slice(0, 160), setAtMs: session.pendingPromptAt };
    try {
      const response = await childRpc("session/prompt", { sessionId: id, prompt: p.prompt }, PROMPT_TIMEOUT_MS);
      const reply = session.assistantText;
      if (reply.trim()) addTurn(session, "assistant", reply, now());
      if (response?.usage) {
        session.usage.inputTokens = Math.max(session.usage.inputTokens, numeric(response.usage.inputTokens));
        session.usage.outputTokens = Math.max(session.usage.outputTokens, numeric(response.usage.outputTokens));
        session.usage.cacheReadTokens = Math.max(session.usage.cacheReadTokens, numeric(response.usage.cachedReadTokens));
        session.usage.cacheCreationTokens = Math.max(session.usage.cacheCreationTokens, numeric(response.usage.cachedWriteTokens));
        session.usage.contextTokens = Math.max(session.usage.contextTokens, numeric(response.usage.totalTokens));
      }
      session.usage.turns += 1;
      session.phase = response?.stopReason === "cancelled" ? "paused" : "idle";
      touch(session);
      usageReceipt(session, response);
      return response || { stopReason: "end_turn" };
    } catch (error) {
      session.phase = "failed";
      touch(session);
      throw error;
    }
  }
  if (method === "session/cancel") {
    const id = String(p.sessionId || "");
    if (!id) throw new Error("sessionId is required");
    const result = await childRpc("session/cancel", { sessionId: id }, 30_000);
    const session = sessionState(id);
    session.phase = "paused";
    touch(session);
    return result || {};
  }
  if (method === "session/status") {
    const id = String(p.sessionId || "");
    if (!id) throw new Error("sessionId is required");
    if (!state.sessions.has(id)) {
      await officialList({});
    }
    return status(sessionState(id));
  }
  if (method === "session/transcript") {
    const id = String(p.sessionId || "");
    if (!id) throw new Error("sessionId is required");
    const session = sessionState(id);
    const limit = Math.max(1, Math.min(Number(p.limit) || 50, MAX_TRANSCRIPT));
    let rows = session.turns;
    if (p.before) rows = rows.filter((turn) => turn.atMs < Number(p.before));
    const page = rows.slice(-limit);
    return { turns: page, before: page.length ? page[0].atMs : null };
  }
  if (method === "session/set_mode" || method === "session/set_model" || method === "session/set_config_option" || method === "session/steer" || method === "session/delete") {
    await ensureInit();
    const result = await childRpc(method, p, 60_000);
    const id = String(p.sessionId || "");
    if (id && state.sessions.has(id) && method === "session/set_model") {
      sessionState(id).model = String(p.modelId || p.model || sessionState(id).model);
      touch(sessionState(id));
    }
    return result || {};
  }
  // Forward the remaining official session methods rather than inventing a
  // protocol surface. Unknown non-session methods stay refused.
  if (String(method).startsWith("session/") || String(method).startsWith("_session/")) {
    await ensureInit();
    return childRpc(method, p, 60_000);
  }
  throw new Error(`unknown method ${method}`);
}

function json(res, statusCode, value) {
  const body = JSON.stringify(value);
  res.writeHead(statusCode, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
  res.end(body);
}
async function handleAcp(req, res) {
  let raw = "";
  req.setEncoding("utf8");
  req.on("data", (chunk) => {
    raw += chunk;
    if (raw.length > MAX_FRAME) req.destroy();
  });
  req.on("end", async () => {
    let body;
    try { body = JSON.parse(raw || "{}"); } catch { return json(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }); }
    const batch = Array.isArray(body) ? body : [body];
    const replies = await Promise.all(batch.map(async (call) => {
      if (!call || call.jsonrpc !== "2.0" || typeof call.method !== "string") {
        return { jsonrpc: "2.0", id: call?.id ?? null, error: { code: -32600, message: "invalid request" } };
      }
      try {
        const result = await rpc(call.method, call.params || {});
        return { jsonrpc: "2.0", id: call.id ?? null, result };
      } catch (error) {
        return { jsonrpc: "2.0", id: call.id ?? null, error: { code: -32000, message: String(error?.message || error) } };
      }
    }));
    return json(res, 200, Array.isArray(body) ? replies : replies[0]);
  });
}
function sse(req, res, url) {
  const sessionId = String(url.searchParams.get("sessionId") || "");
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  res.write(`: codex acp ${sessionId || "all"}\n\n`);
  const rows = state.subscribers.get(sessionId) || new Set();
  rows.add(res);
  state.subscribers.set(sessionId, rows);
  const timer = setInterval(() => { try { res.write(": keepalive\n\n"); } catch { /* closed */ } }, KEEPALIVE_MS);
  timer.unref?.();
  req.on("close", () => {
    clearInterval(timer);
    rows.delete(res);
    if (!rows.size) state.subscribers.delete(sessionId);
  });
}
const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url || "/", `http://${host}:${port}`); } catch { return json(res, 400, { error: "bad-url" }); }
  if (req.method === "POST" && (url.pathname === "/v1/acp" || url.pathname === "/acp" || url.pathname === "/rpc")) return handleAcp(req, res);
  if (req.method === "GET" && (url.pathname === "/sse" || url.pathname === "/events")) return sse(req, res, url);
  if (req.method === "GET" && (url.pathname === "/health" || url.pathname === "/v1/health")) {
    return json(res, 200, {
      ok: true,
      schema: "fpl.codex-acp-bridge.health@1",
      desktop_id: desktopId,
      adapter_version: adapterVersion,
      codex_version: codexVersion,
      pid: process.pid,
      sessions: state.sessions.size,
      initialized: Boolean(state.initialized),
      projection: hasProjection
        ? {
            status: state.projection ? "ok" : "denied",
            reason: state.projectionError,
            digest: state.projectionDigest,
            revision: state.projection?.catalog_revision || null,
            provider: state.projection?.provider_id || null,
            model: state.projection?.model || null,
            expires_at: state.projection?.expires_at || null,
            auto_restart: projectionAutoRestart,
          }
        : { status: "not-configured" },
      mcp: mcpProjectionFile
        ? {
            status: state.mcpProjection ? "ok" : "denied",
            reason: state.mcpError,
            digest: state.mcpProjection?.digest || null,
            catalog_digest: state.mcpProjection?.catalog_digest || null,
            tools: state.mcpProjection?.tools?.map((tool) => tool.name) || [],
          }
        : { status: "not-configured" },
    });
  }
  return json(res, 404, { error: "not-found" });
});

function startChild() {
  const finalArgs = [agentPath];
  const selected = loadProjection();
  const mcp = loadMcpProjection();
  const env = {
    PATH: process.env.PATH || "",
    HOME: codexHome,
    CODEX_HOME: codexHome,
    NO_BROWSER: process.env.NO_BROWSER || "1",
    ...extraEnv,
    ...(selected?.env || {}),
  };
  if (mcp) {
    const config = { ...(selected?.config || {}) };
    Object.assign(config, mcpConfig(mcp) || {});
    env.CODEX_CONFIG = JSON.stringify(config);
  }
  state.childExtraEnv = { ...extraEnv, ...(selected?.env || {}), ...(env.CODEX_CONFIG ? { CODEX_CONFIG: env.CODEX_CONFIG } : {}) };
  state.childConfigDigest = configDigest(selected);
  // Do not pass provider credentials or the caller's full environment through.
  state.child = spawn(process.execPath, finalArgs, { stdio: ["pipe", "pipe", "pipe"], env });
  state.child.once("error", (error) => {
    process.stderr.write(`codex-acp-bridge: adapter start failed: ${String(error?.message || error)}\n`);
    process.exitCode = 1;
  });
  state.child.once("exit", (code, signal) => {
    if (!state.stopping && !state.restarting) process.stderr.write(`codex-acp-bridge: adapter exited code=${code} signal=${signal || "none"}\n`);
    for (const pending of state.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("adapter exited"));
    }
    state.pending.clear();
    if (state.restarting) return;
    server.close(() => process.exit(code && code > 0 ? code : 0));
  });
  state.child.stderr.setEncoding("utf8");
  state.child.stderr.on("data", (chunk) => {
    const text = String(chunk).replace(/\s+$/g, "");
    if (text) process.stderr.write(`codex-acp: ${boundedText(text, 2000)}\n`);
  });
  const lines = readline.createInterface({ input: state.child.stdout });
  lines.on("line", handleChildLine);
}

function restartChild() {
  if (!state.child || state.restarting) return;
  state.restarting = true;
  try { state.child.kill("SIGTERM"); } catch { /* already gone */ }
  setTimeout(() => {
    state.restarting = false;
    state.initialized = null;
    state.initPromise = null;
    state.sessions.clear();
    startChild();
  }, 200).unref?.();
}

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  state.stopping = true;
  try { state.child?.kill("SIGTERM"); } catch { /* already gone */ }
  setTimeout(() => { try { state.child?.kill("SIGKILL"); } catch { /* already gone */ } }, 2000).unref?.();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2500).unref?.();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

startChild();
if (hasProjection) {
  const timer = setInterval(refreshProjection, Math.max(250, projectionRefreshMs));
  timer.unref?.();
}
server.listen(port, host, () => {
  process.stdout.write(`${JSON.stringify({
    schema: "fpl.codex-acp-bridge.started@1",
    desktop_id: desktopId,
    host,
    port,
    endpoint: `http://${host}:${port}/v1/acp`,
    sse: `http://${host}:${port}/sse`,
    codex_home: codexHome,
    adapter_version: adapterVersion,
    codex_version: codexVersion,
    agent: path.basename(agentPath),
    projection: hasProjection
      ? { status: state.projection ? "ok" : "denied", digest: state.projectionDigest, revision: state.projection?.catalog_revision || null, provider: state.projection?.provider_id || null, model: state.projection?.model || null }
      : { status: "not-configured" },
    mcp: mcpProjectionFile
      ? { status: state.mcpProjection ? "ok" : "denied", digest: state.mcpProjection?.digest || null, tools: state.mcpProjection?.tools?.length || 0, reason: state.mcpError }
      : { status: "not-configured" },
  })}\n`);
});
