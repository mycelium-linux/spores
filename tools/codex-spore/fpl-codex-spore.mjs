#!/usr/bin/env node
/**
 * Desktop-scoped manager for the managed Codex Spore.
 *
 * `loam install` is the only package write authority. This tool adds the
 * Desktop installation projection (official adapter identity, isolated
 * CODEX_HOME, loopback endpoint, auth consent state, usage receipt path) to that
 * Desktop's VFS. It never writes global config, reads provider credentials, or
 * starts a login without the user's explicit consent.
 */
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HERE = path.dirname(new URL(import.meta.url).pathname);
const REPO = path.resolve(HERE, "../..");
const DEFAULT_PACKAGE = path.join(REPO, "spores/codex-agents");
const DEFAULT_WIT = path.join(DEFAULT_PACKAGE, "wit/acp-agents.wit");
const DEFAULT_LOAM = process.env.FPL_LOAM || "/home/ajmwagar/loam-live-activation/target/release/loam";
const DEFAULT_VFS = process.env.FPL_VFS || path.join(os.homedir(), ".local/bin/fungos-vfs");
const DEFAULT_ACP = process.env.FPL_CODEX_ACP || "/home/ajmwagar/.cache/agora-tmp-relocated/20261208/sqs/opt/acp/node_modules/.bin/codex-acp";
const DEFAULT_CODEX = process.env.FPL_CODEX_CLI || "/home/ajmwagar/.cache/agora-tmp-relocated/20261208/sqs/opt/acp/node_modules/.bin/codex";
const ADAPTER_VERSION = "2.1.1";
const CODEX_VERSION = "0.159.3";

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
function run(command, args, env = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", env: { ...process.env, ...env }, timeout: 180000 });
  if (result.error) fail(`${path.basename(command)} failed to start`, { error: String(result.error) });
  if (result.status !== 0) fail(`${path.basename(command)} exited ${result.status}`, { stdout: result.stdout, stderr: result.stderr });
  return result.stdout;
}
function runShared(sharedRoot, args, env = {}) {
  if (!sharedRoot) return null;
  const result = spawnSync(process.execPath, [path.join(HERE, "shared-lane.mjs"), ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: 120000,
  });
  let value = null;
  try { value = JSON.parse(result.stdout || "{}"); } catch { value = null; }
  return { status: result.status, value, stderr: result.stderr };
}
function sharedRoute(mode) {
  if (mode === "device-code") return "official-cli";
  if (mode === "siwc-app-oauth" || mode === "console-oauth") return "app-oauth";
  if (mode === "api-key") return "api-key";
  if (mode === "enterprise-access-token") return "enterprise-access-token";
  return null;
}
function sha256File(file) {
  if (!file || !fs.existsSync(file)) return null;
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}
function lockDigest(pkg) {
  const lock = fs.readFileSync(path.join(pkg, "spore.lock"), "utf8");
  const match = /^digest\s+([0-9a-f]{64})$/m.exec(lock);
  if (!match) fail("spore.lock has no digest", { pkg });
  return match[1];
}
function version(pkg) {
  const text = fs.readFileSync(path.join(pkg, "spore.toml"), "utf8");
  return /^version\s*=\s*"([^"]+)"/m.exec(text)?.[1] || null;
}
function grants(pkg) {
  const lines = fs.readFileSync(path.join(pkg, "spore.toml"), "utf8").split("\n");
  const found = [];
  let inGrants = false;
  for (const line of lines) {
    const section = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (section) { inGrants = section[1] === "grants"; continue; }
    if (!inGrants) continue;
    const match = /^\s*"([^"]+)"\s*=\s*"([^"]*)"/.exec(line);
    if (match) found.push({ capability: match[1], reason: match[2] });
  }
  return found;
}
function loamStatus(loam, root) { return JSON.parse(run(loam, ["status", "--root", root, "--json"])); }
function installPackage(loam, pkg, root) { return JSON.parse(run(loam, ["install", pkg, "--root", root, "--allow-unsigned-dev"])); }
function vfsPut(vfs, root, file, target, cas) { run(vfs, ["--root", root, "put", file, target], cas ? { FUNGOS_VFS_CAS: cas } : {}); }
function vfsGet(vfs, root, target, cas) { return run(vfs, ["--root", root, "get", target], cas ? { FUNGOS_VFS_CAS: cas } : {}); }
function vfsRm(vfs, root, target, cas) {
  const result = spawnSync(vfs, ["--root", root, "rm", target], { encoding: "utf8", env: { ...process.env, ...(cas ? { FUNGOS_VFS_CAS: cas } : {}) } });
  if (result.status !== 0 && !/not found|missing|no such/i.test(String(result.stderr || ""))) fail("remove VFS profile failed", { target, stderr: result.stderr });
}
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8")); }
function readJsonOrNull(file) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } }
function tempJson(value) {
  const file = path.join(os.tmpdir(), `fpl-codex-spore-${process.pid}-${crypto.randomUUID()}.json`);
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  return file;
}
function profileTarget(desktopId) { return `spores/installs/${desktopId}/codex.json`; }
function mcpTarget(desktopId) { return `spores/installs/${desktopId}/codex.mcp.json`; }
function acpTarget() { return "agents/codex-acp.json"; }
function authPath(desktopRoot) { return path.join(desktopRoot, "home/codex/auth-state.json"); }
function receiptsPath(desktopRoot) { return path.join(desktopRoot, "receipts/codex"); }
function bridgePath() { return path.join(HERE, "codex-acp-bridge.mjs"); }
function projectionArgs({ projectionFile, projectionVfs, projectionRoot, projectionTarget, desktopId, projectionRefreshMs, projectionAutoRestart }) {
  const args = [];
  if (projectionFile) args.push("--projection", path.resolve(projectionFile));
  else if (projectionVfs && projectionRoot) args.push("--projection-vfs", projectionVfs, "--projection-vfs-root", path.resolve(projectionRoot), "--projection-target", projectionTarget);
  if (projectionFile || (projectionVfs && projectionRoot)) {
    args.push("--projection-desktop-id", desktopId, "--projection-refresh-ms", String(projectionRefreshMs));
    if (projectionAutoRestart) args.push("--projection-auto-restart");
  }
  return args;
}
function projectionRecord({ projectionFile, projectionVfs, projectionRoot, projectionTarget, desktopId, projectionRefreshMs, projectionAutoRestart }) {
  const configured = Boolean(projectionFile || (projectionVfs && projectionRoot));
  return {
    schema: "fpl.codex.provider-projection-binding@1",
    configured,
    canonical_target: "inference/projections/codex.json",
    file: projectionFile ? path.resolve(projectionFile) : null,
    vfs: projectionVfs || null,
    vfs_root: projectionRoot ? path.resolve(projectionRoot) : null,
    target: projectionTarget,
    auto_refresh: configured,
    refresh_ms: Number(projectionRefreshMs) || 1000,
    auto_restart_on_change: Boolean(projectionAutoRestart),
    secret_material: "absent; the selected entry carries only an opaque host handle",
  };
}
function authModes() {
  return {
    "device-code": {
      supported: true,
      status: "official-documented-beta",
      command: ["codex", "login", "--device-auth"],
      consent: [
        "Enable device-code login in ChatGPT security settings for a personal account, or by the workspace admin.",
        "Complete the browser verification and one-time code with the user's own ChatGPT plan or workspace entitlement.",
        "Do not copy or replay the official CLI auth cache.",
      ],
      token_material: "owned by official Codex CLI; never read, copied, or logged by FPL",
    },
    "siwc-app-oauth": {
      supported: true,
      separate_entitlement: true,
      command: null,
      docs: "https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server",
      scopes: ["openid", "profile", "email", "offline_access", "resource.invoke", "chatgpt.tokens.use.direct"],
      resource: "https://api.openai.com/v1",
      consent: [
        "The app owner separately registers an SIWC OAuth client and stable ext_agent_host_id.",
        "The user explicitly approves that app and its ChatGPT-plan scopes.",
        "The app-owned token is supplied to app-server; a private CLI token is never reused.",
      ],
      token_material: "app-owned OAuth token; separate from CLI device login",
    },
    "api-key": {
      supported: true,
      separate_billing: true,
      command: ["codex", "login", "--with-api-key"],
      consent: ["Use only an explicitly authorized OpenAI Platform API key and billing route."],
    },
    "enterprise-access-token": {
      supported: true,
      separate_billing: true,
      command: ["codex", "login", "--with-access-token"],
      consent: ["Workspace owner enables access-token creation for a trusted non-interactive workflow."],
    },
  };
}
function profile({ desktopId, desktopRoot, provider, status, config, mcp, adapter, previous = null }) {
  const record = status.installs.find((item) => item.id === "fpl.codex");
  if (!record) fail("loam status has no fpl.codex install", { status });
  return {
    schema: "fpl.desktop-spore-install@1",
    desktop_id: desktopId,
    install_id: "codex",
    profile: "codex",
    package: {
      spore_id: record.id,
      version: record.version,
      lock_digest: lockDigest(provider),
      package_digest: record.package_digest,
      generation: record.current,
      previous_generation: record.previous,
      previous_package_digest: previous?.package?.package_digest || null,
    },
    adapter: {
      source: "official",
      acp: {
        name: "@agentclientprotocol/codex-acp",
        version: adapter.acpVersion,
        dist_sha256: adapter.acpSha256,
        path: adapter.acpPath,
      },
      cli: {
        name: "@openai/codex",
        version: adapter.codexVersion,
        binary_sha256: adapter.codexSha256,
        path: adapter.codexPath,
      },
      note: "The bridge runs the unmodified official ACP adapter; the Spore only projects ACP into soil:agents.",
    },
    command: {
      name: "codex-agents",
      spore_id: record.id,
      module: "module.wasm",
      role: "probe/control through the Desktop endpoint",
    },
    config: {
      acp: { endpoint: config.endpoint, config_path: acpTarget() },
      codex_home: config.codexHome,
      bridge: {
        tool: bridgePath(),
        host: "127.0.0.1",
        port: config.port,
        health: `http://127.0.0.1:${config.port}/health`,
        sse: `http://127.0.0.1:${config.port}/sse`,
        permission_policy: "deny",
      },
      worktree: {
        mode: "per-task-git",
        durable_session: "official Codex app-server thread id",
        detach: "independent execution; attach does not cancel",
      },
      provider_projection: config.providerProjection || null,
      mcp_projection: config.mcpProjection || null,
    },
    auth: {
      default: "device-code",
      modes: authModes(),
      consent_required: true,
      executed: false,
      mock_only: true,
      siwc: "separate entitlement; not general inference authorization",
      shared_lane: config.sharedRoot ? {
        root: path.resolve(config.sharedRoot),
        contract_lock: path.join(HERE, "shared-contract.lock.json"),
        command: "tools/codex-spore/shared-lane.mjs",
        note: "Codex delegates consent/status/revoke and normalized usage validation to the pinned shared lane",
      } : null,
    },
    usage: {
      schema: "fpl.codex.usage.receipt@1",
      normalized_schema: "fpl.provider.usage.v1",
      receipt_dir: receiptsPath(desktopRoot),
      content: "omitted",
    },
    grants: grants(provider),
    capabilities: [
      { interface: "mycelium:acp-agents/observe@0.1.0", grant: "soil:http" },
      { interface: "mycelium:acp-agents/control@0.1.0", grant: "soil:http" },
      { interface: "mycelium:acp-agents/dispatch@0.1.0", grant: "soil:http" },
      { interface: "soil:vfs/vfs@1.0.0", grant: "soil:vfs" },
      { interface: "soil:vfs-mut/vfs-mut@0.1.0", grant: "soil:vfs-mut" },
    ],
    views: [],
    resource_handlers: [],
    mcp: {
      endpoint: "https://mcp.fpl.dev/mcp",
      acp_origin: `http://127.0.0.1:${config.port}`,
      projection_path: mcpTarget(desktopId),
      tool_count: mcp.tools.length,
      tools: mcp.tools.map((tool) => tool.tool),
    },
    revision: previous ? Number(previous.revision || 0) + 1 : 1,
    updated_at: new Date().toISOString(),
  };
}
function mcpProjectionRecord(file) {
  if (!file) return null;
  const resolved = path.resolve(file);
  return {
    schema: "fpl.codex.mcp-projection-binding@1",
    path: resolved,
    digest: fs.existsSync(resolved) ? sha256File(resolved) : null,
    loaded_at: new Date().toISOString(),
    note: "Codex reads this per-Desktop projection; no global MCP config is written",
  };
}
function parseConfig(args, defaults = {}) {
  return {
    port: Number(take(args, "--port", String(defaults.port || 47824))),
    endpoint: take(args, "--acp-endpoint", defaults.endpoint || `http://127.0.0.1:${take(args, "--port", String(defaults.port || 47824))}/v1/acp`),
    codexHome: take(args, "--codex-home", defaults.codexHome || null),
  };
}
function buildProjection(wit) {
  return JSON.parse(run(process.execPath, [path.join(HERE, "project-mcp.mjs"), wit]));
}
function requireFile(label, value) {
  if (!value || !fs.existsSync(value)) fail(`${label} is required and was not found`, { path: value });
  return path.resolve(value);
}
function main() {
  const args = process.argv.slice(2);
  const command = args.shift();
  if (!command || !["install", "upgrade", "status", "uninstall", "mock-login", "mock-logout", "login", "siwc", "logout", "serve", "bridge-command"].includes(command)) {
    fail("usage: fpl-codex-spore.mjs install|upgrade|status|uninstall|mock-login|mock-logout|login|siwc|logout|serve|bridge-command --desktop-root DIR --desktop-id ID [options]");
  }
  const loam = take(args, "--loam", DEFAULT_LOAM);
  const vfs = take(args, "--vfs", DEFAULT_VFS);
  const desktopRoot = take(args, "--desktop-root");
  const desktopId = take(args, "--desktop-id");
  if (!desktopRoot || !desktopId) fail("--desktop-root and --desktop-id are required");
  const desktopRootAbs = path.resolve(desktopRoot);
  const sporesRoot = path.join(desktopRootAbs, "spores");
  const vfsRoot = path.join(desktopRootAbs, "vfs");
  const cas = take(args, "--cas", process.env.FPL_VFS_CAS || null);
  const provider = take(args, "--provider", process.env.FPL_CODEX_PROVIDER || DEFAULT_PACKAGE);
  const wit = take(args, "--wit", process.env.FPL_CODEX_WIT || DEFAULT_WIT);
  const acpPath = take(args, "--codex-acp", DEFAULT_ACP);
  const codexPath = take(args, "--codex-cli", DEFAULT_CODEX);
  const acpVersion = take(args, "--adapter-version", ADAPTER_VERSION);
  const codexVersion = take(args, "--codex-version", CODEX_VERSION);
  const port = Number(take(args, "--port", "47824"));
  const endpoint = take(args, "--acp-endpoint", `http://127.0.0.1:${port}/v1/acp`);
  const codexHome = path.resolve(take(args, "--codex-home", path.join(desktopRootAbs, "home/codex")));
  const projectionFile = take(args, "--provider-projection", process.env.FPL_CODEX_PROVIDER_PROJECTION || null);
  const projectionVfs = take(args, "--provider-projection-vfs", null);
  const projectionRoot = take(args, "--provider-projection-root", null);
  const projectionTarget = take(args, "--provider-projection-target", "inference/projections/codex.json");
  const projectionRefreshMs = take(args, "--provider-projection-refresh-ms", "1000");
  const projectionAutoRestart = flag(args, "--provider-projection-auto-restart");
  const mcpProjection = take(args, "--mcp-projection", process.env.FPL_CODEX_MCP_PROJECTION || null);
  let sharedRoot = take(args, "--shared-root", process.env.FPL_MANAGED_HARNESSES_ROOT || null);
  const mode = take(args, "--mode", "device-code");
  const execute = flag(args, "--execute");
  const mock = flag(args, "--mock");
  const yes = flag(args, "--yes");
  if (args.length) fail(`unknown arguments: ${args.join(" ")}`);

  fs.mkdirSync(vfsRoot, { recursive: true, mode: 0o700 });
  fs.mkdirSync(sporesRoot, { recursive: true, mode: 0o700 });
  fs.mkdirSync(codexHome, { recursive: true, mode: 0o700 });

  const previous = (() => { try { return JSON.parse(vfsGet(vfs, vfsRoot, profileTarget(desktopId), cas)); } catch { return null; } })();
  if (!sharedRoot && previous?.auth?.shared_lane?.root) sharedRoot = previous.auth.shared_lane.root;

  if (command === "status") {
    const status = loamStatus(loam, sporesRoot);
    const shared = sharedRoot ? runShared(sharedRoot, ["status", "--shared-root", path.resolve(sharedRoot), "--desktop-root", desktopRootAbs, "--desktop-id", desktopId, "--vfs", vfs, ...(cas ? ["--cas", cas] : [])]) : null;
    process.stdout.write(`${JSON.stringify({ schema: "fpl.desktop-spore-status@1", desktop_id: desktopId, profile: previous, mock_auth: readJsonOrNull(authPath(desktopRootAbs)), shared_status: shared?.value || null, codex_home: codexHome, loam: status }, null, 2)}\n`);
    return;
  }
  if (command === "bridge-command") {
    process.stdout.write(`${JSON.stringify({
      schema: "fpl.codex.bridge-command@1",
      command: process.execPath,
      args: [bridgePath(), "--agent", acpPath, "--codex-home", codexHome, "--port", String(port), "--desktop-id", desktopId, "--receipts", receiptsPath(desktopRootAbs), "--adapter-version", acpVersion, "--codex-version", codexVersion, ...(mcpProjection ? ["--mcp-projection", path.resolve(mcpProjection)] : []), ...projectionArgs({ projectionFile, projectionVfs, projectionRoot, projectionTarget, desktopId, projectionRefreshMs, projectionAutoRestart })],
      env: { CODEX_HOME: codexHome, NO_BROWSER: "1" },
    }, null, 2)}\n`);
    return;
  }
  if (command === "serve") {
    if (!fs.existsSync(acpPath)) fail("official codex-acp adapter is not installed", { path: acpPath });
    const child = spawnSync(process.execPath, [
      bridgePath(), "--agent", path.resolve(acpPath), "--codex-home", codexHome, "--port", String(port),
      "--desktop-id", desktopId, "--receipts", receiptsPath(desktopRootAbs),
      "--adapter-version", acpVersion, "--codex-version", codexVersion,
      ...(mcpProjection ? ["--mcp-projection", path.resolve(mcpProjection)] : []),
      ...projectionArgs({ projectionFile, projectionVfs, projectionRoot, projectionTarget, desktopId, projectionRefreshMs, projectionAutoRestart }),
    ], { stdio: "inherit", env: { ...process.env, CODEX_HOME: codexHome, NO_BROWSER: "1" } });
    process.exit(child.status ?? 1);
  }
  if (command === "login" || command === "siwc" || command === "logout") {
    const selectedMode = command === "siwc" ? "siwc-app-oauth" : mode;
    const selected = authModes()[selectedMode];
    if (!selected) fail(`unknown auth mode ${selectedMode}`);
    if (command === "logout") {
      const shared = sharedRoot ? runShared(sharedRoot, ["revoke", "--shared-root", path.resolve(sharedRoot), "--desktop-root", desktopRootAbs, "--desktop-id", desktopId, "--vfs", vfs, ...(cas ? ["--cas", cas] : []), "--reason", "official Codex logout requested"]) : null;
      process.stdout.write(`${JSON.stringify({
        schema: "fpl.managed-harness.consent-required@1",
        desktop_id: desktopId,
        harness: "codex",
        action: "logout",
        command: "codex logout",
        consent: ["Logout runs the official Codex CLI against this Desktop's CODEX_HOME only."],
        shared_lane: shared?.value || null,
        executed: false,
        reason: "requires explicit user authorization; no logout was attempted",
      }, null, 2)}\n`);
      process.exitCode = 2;
      return;
    }
    const canExecute = command === "login" && execute && yes && process.env.FPL_CODEX_USER_CONSENT === "1" && selectedMode === "device-code";
    if (!canExecute) {
      const shared = !sharedRoot ? null : command === "siwc"
        ? runShared(sharedRoot, ["consent", "--shared-root", path.resolve(sharedRoot), "--desktop-root", desktopRootAbs, "--desktop-id", desktopId, "--vfs", vfs, ...(cas ? ["--cas", cas] : []), "--mode", selectedMode, "--route", sharedRoute(selectedMode) || "app-oauth"])
        : runShared(sharedRoot, ["consent", "--shared-root", path.resolve(sharedRoot), "--desktop-root", desktopRootAbs, "--desktop-id", desktopId, "--vfs", vfs, ...(cas ? ["--cas", cas] : []), "--mode", selectedMode, "--route", sharedRoute(selectedMode) || "official-cli"]);
      process.stdout.write(`${JSON.stringify({
        schema: "fpl.managed-harness.consent-required@1",
        desktop_id: desktopId,
        harness: "codex",
        mode: selectedMode,
        command: selected.command ? selected.command.join(" ") : `app OAuth: ${selected.docs || "(official app flow)"}`,
        consent: selected.consent || [],
        token_material: selected.token_material,
        shared_lane: shared?.value || null,
        executed: false,
        reason: command === "siwc"
          ? "SIWC is a separate app-owned entitlement; no CLI token is reused and no OAuth app was registered"
          : "requires explicit user authorization; no login was attempted",
      }, null, 2)}\n`);
      process.exitCode = 2;
      return;
    }
    if (!fs.existsSync(codexPath)) fail("official Codex CLI is not installed", { path: codexPath });
    const child = spawnSync(codexPath, ["login", "--device-auth"], { stdio: "inherit", env: { ...process.env, CODEX_HOME: codexHome, NO_BROWSER: "0" } });
    process.exit(child.status ?? 1);
  }
  if (command === "mock-login" || command === "mock-logout") {
    if (!mock) fail("mock-login/mock-logout require --mock");
    const stateFile = authPath(desktopRootAbs);
    if (command === "mock-login") {
      fs.mkdirSync(path.dirname(stateFile), { recursive: true, mode: 0o700 });
      fs.writeFileSync(stateFile, `${JSON.stringify({ schema: "fpl.managed-harness.mock-auth@1", desktop_id: desktopId, harness: "codex", account: `mock:${desktopId}:codex`, mock: true, credentials: "none", logged_in_at: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
    } else {
      try { fs.unlinkSync(stateFile); } catch { /* absent is already logged out */ }
    }
    process.stdout.write(`${JSON.stringify({ schema: "fpl.managed-harness.mock-auth-result@1", desktop_id: desktopId, harness: "codex", action: command, credentials: "none", state_file: stateFile }, null, 2)}\n`);
    return;
  }
  if (command === "uninstall") {
    vfsRm(vfs, vfsRoot, profileTarget(desktopId), cas);
    vfsRm(vfs, vfsRoot, mcpTarget(desktopId), cas);
    vfsRm(vfs, vfsRoot, acpTarget(), cas);
    process.stdout.write(`${JSON.stringify({ schema: "fpl.desktop-spore-uninstall@1", desktop_id: desktopId, removed: ["profile", "mcp", "codex-acp"], packages_retained: true, user_work_untouched: true }, null, 2)}\n`);
    return;
  }
  if (command === "install" || command === "upgrade") {
    requireFile("spore package", provider);
    const expected = lockDigest(provider);
    installPackage(loam, provider, sporesRoot);
    const status = loamStatus(loam, sporesRoot);
    const actual = status.installs.find((item) => item.id === "fpl.codex");
    if (!actual || actual.package_digest !== expected) fail("installed package digest does not match pinned spore.lock", { expected, actual });
    const mcp = buildProjection(wit);
    const adapter = {
      acpPath: fs.existsSync(acpPath) ? path.resolve(acpPath) : null,
      acpVersion,
      acpSha256: sha256File(acpPath),
      codexPath: fs.existsSync(codexPath) ? path.resolve(codexPath) : null,
      codexVersion,
      codexSha256: sha256File(codexPath),
    };
    const projectionBinding = projectionRecord({ projectionFile, projectionVfs, projectionRoot, projectionTarget, desktopId, projectionRefreshMs, projectionAutoRestart });
    const value = profile({ desktopId, desktopRoot: desktopRootAbs, provider, status, config: { endpoint, port, codexHome, providerProjection: projectionBinding, mcpProjection: mcpProjectionRecord(mcpProjection), sharedRoot }, mcp, adapter, previous: command === "upgrade" ? previous : null });
    const writeProfile = (target, record) => {
      const file = tempJson(record);
      try { vfsPut(vfs, vfsRoot, file, target, cas); } finally { fs.unlinkSync(file); }
    };
    writeProfile(profileTarget(desktopId), value);
    writeProfile(mcpTarget(desktopId), mcp);
    writeProfile(acpTarget(), { endpoint, harness: "codex", config: "spores/installs/" + desktopId + "/codex.json" });
    process.stdout.write(`${JSON.stringify({ schema: command === "install" ? "fpl.desktop-spore-install-result@1" : "fpl.desktop-spore-upgrade@1", desktop_id: desktopId, profile: value, loam: status }, null, 2)}\n`);
    return;
  }
  fail(`unsupported command ${command}`);
}

try { main(); } catch (error) {
  process.stderr.write(`${JSON.stringify({ error: error.message, detail: error.detail || null }, null, 2)}\n`);
  process.exit(1);
}
