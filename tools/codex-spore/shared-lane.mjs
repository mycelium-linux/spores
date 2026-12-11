#!/usr/bin/env node
/**
 * Consumer for the shared managed-harness consent/entitlement/usage lane.
 *
 * This file contains no consent, entitlement, handle, or usage rules of its own.
 * It verifies the pinned shared files, then calls the shared implementation.
 * The Codex Spore remains harness-specific: it only decides how to execute the
 * official Codex CLI and how to start the official ACP adapter after consent.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const HERE = path.dirname(new URL(import.meta.url).pathname);
const LOCK_FILE = path.join(HERE, "shared-contract.lock.json");

function fail(message, detail = {}) {
  const error = new Error(message);
  error.detail = detail;
  throw error;
}
function sha256File(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}
export function sharedRoot(options = {}) {
  return path.resolve(options.sharedRoot || process.env.FPL_MANAGED_HARNESSES_ROOT || fail("shared root is required (--shared-root or FPL_MANAGED_HARNESSES_ROOT)"));
}
export function verifySharedContract(root, { lockFile = LOCK_FILE } = {}) {
  const lock = JSON.parse(fs.readFileSync(lockFile, "utf8"));
  const mismatches = [];
  for (const [relative, expected] of Object.entries(lock.files)) {
    const file = path.join(root, relative);
    if (!fs.existsSync(file)) {
      mismatches.push({ file: relative, reason: "missing" });
      continue;
    }
    const actual = sha256File(file);
    if (actual !== expected) mismatches.push({ file: relative, expected, actual, reason: "sha256-mismatch" });
  }
  if (mismatches.length) fail("shared harness contract is not the pinned version", { root, mismatches, expected_commit: lock.shared_commit });
  return { lock, root };
}
export async function loadShared({ sharedRoot: root = null, verify = true } = {}) {
  const resolved = path.resolve(root || sharedRoot());
  const contract = verify ? verifySharedContract(resolved) : { root: resolved, lock: null };
  const account = await import(new URL(`file://${path.join(resolved, "tools/harness-account.mjs")}`));
  const policy = await import(new URL(`file://${path.join(resolved, "tools/provider-policy.mjs")}`));
  const usage = await import(new URL(`file://${path.join(resolved, "tools/usage-ingest.mjs")}`));
  const stores = await import(new URL(`file://${path.join(resolved, "tools/store-select.mjs")}`));
  const vfs = await import(new URL(`file://${path.join(resolved, "tools/vfs-store.mjs")}`));
  return { root: resolved, contract, account, policy, usage, stores, vfs };
}
function makeStore(sharedApi, { store = null, vfs = null, root = null, cas = null } = {}) {
  if (store) return store;
  if (vfs === "memory") return sharedApi.vfs.createMemoryStore();
  return sharedApi.stores.inferStore({ vfs, root, cas });
}
function loadCodexProfile(sharedApi, root, { store, desktopId }) {
  const fresh = JSON.parse(fs.readFileSync(path.join(root, "profiles/codex.json"), "utf8"));
  const current = store.get("harnesses/codex.json");
  if (!current) store.put("harnesses/codex.json", fresh);
  return sharedApi.account.loadProfile({ store, harness: "codex", desktopId });
}

export async function consumeEntitlement({ sharedRoot: root = null, store = null, vfs = null, root: vfsRoot = null, cas = null, desktopId = "unknown", mode = null, route = null, requested = {} } = {}) {
  const api = await loadShared({ sharedRoot: root });
  const state = makeStore(api, { store, vfs, root: vfsRoot, cas });
  const profile = loadCodexProfile(api, api.root, { store: state, desktopId });
  return api.policy.evaluateEntitlement(profile, { desktop_id: desktopId, mode, route, requested });
}

export async function consumeConsent({ sharedRoot: root = null, store = null, vfs = null, root: vfsRoot = null, cas = null, desktopId = "unknown", mode = null, route = null, requested = {}, scope = "once", now = Date.now() } = {}) {
  const api = await loadShared({ sharedRoot: root });
  const state = makeStore(api, { store, vfs, root: vfsRoot, cas });
  const profile = loadCodexProfile(api, api.root, { store: state, desktopId });
  return api.account.requestConsent({ store: state, profile, desktopId, mode, route, requested, requestedScope: scope, now });
}

export async function consumeGrant({ sharedRoot: root = null, store = null, vfs = null, root: vfsRoot = null, cas = null, desktopId = "unknown", requestId, decision = "allow", grantedBy = "desktop-user", now = Date.now() } = {}) {
  const api = await loadShared({ sharedRoot: root });
  const state = makeStore(api, { store, vfs, root: vfsRoot, cas });
  const profile = loadCodexProfile(api, api.root, { store: state, desktopId });
  const request = api.account.getConsentRequest({ store: state, harness: "codex", requestId });
  return api.account.grantConsent({ store: state, profile, request, decision, grantedBy, now });
}

export async function consumeStatus({ sharedRoot: root = null, store = null, vfs = null, root: vfsRoot = null, cas = null, desktopId = "unknown", now = Date.now() } = {}) {
  const api = await loadShared({ sharedRoot: root });
  const state = makeStore(api, { store, vfs, root: vfsRoot, cas });
  return api.account.getStatus({ store: state, harness: "codex", desktopId, now });
}

export async function consumeRevoke({ sharedRoot: root = null, store = null, vfs = null, root: vfsRoot = null, cas = null, reason = "user revoked", revokedBy = "desktop-user", now = Date.now() } = {}) {
  const api = await loadShared({ sharedRoot: root });
  const state = makeStore(api, { store, vfs, root: vfsRoot, cas });
  return api.account.revokeConsent({ store: state, harness: "codex", reason, revokedBy, now });
}

export async function consumeUsage({ sharedRoot: root = null, store = null, vfs = null, root: vfsRoot = null, cas = null, desktopId = "unknown", payload, kind = "codex", route = "direct", mode = null, now = new Date().toISOString() } = {}) {
  const api = await loadShared({ sharedRoot: root });
  const state = makeStore(api, { store, vfs, root: vfsRoot, cas });
  const profile = loadCodexProfile(api, api.root, { store: state, desktopId });
  return api.account.ingestUsage({ store: state, profile, payload, kind, desktopId, route, mode, now });
}

function parse(argv) {
  const args = [...argv];
  const command = args.shift();
  const take = (name, fallback = null) => {
    const index = args.indexOf(name);
    if (index === -1) return fallback;
    const value = args[index + 1];
    args.splice(index, 2);
    return value;
  };
  const has = (name) => {
    const index = args.indexOf(name);
    if (index === -1) return false;
    args.splice(index, 1);
    return true;
  };
  return { command, args, take, has };
}

export async function main(argv = process.argv.slice(2)) {
  const { command, args, take, has } = parse(argv);
  const root = take("--shared-root", process.env.FPL_MANAGED_HARNESSES_ROOT || null);
  if (!root) fail("--shared-root or FPL_MANAGED_HARNESSES_ROOT is required");
  if (command === "verify") {
    const { lock } = verifySharedContract(path.resolve(root));
    process.stdout.write(`${JSON.stringify({ schema: "fpl.codex.shared-contract.verify@1", ok: true, shared_commit: lock.shared_commit, files: Object.keys(lock.files), schemas: lock.schemas }, null, 2)}\n`);
    return;
  }
  const desktopId = take("--desktop-id", "unknown");
  const desktopRoot = take("--desktop-root", null);
  const vfsRoot = take("--root", desktopRoot ? path.join(desktopRoot, "vfs") : null);
  const vfs = take("--vfs", process.env.FPL_VFS || null);
  const cas = take("--cas", process.env.FUNGOS_VFS_CAS || null);
  const mode = take("--mode", null);
  const route = take("--route", null);
  const base = { sharedRoot: root, vfs, root: vfsRoot, cas, desktopId };
  const requested = JSON.parse(take("--requested", "{}"));
  let result;
  if (command === "entitlement") result = await consumeEntitlement({ ...base, mode, route, requested });
  else if (command === "consent") result = await consumeConsent({ ...base, mode, route, requested, scope: take("--scope", "once") });
  else if (command === "grant") result = await consumeGrant({ ...base, requestId: take("--request", null), decision: take("--decision", "allow"), grantedBy: take("--granted-by", "desktop-user") });
  else if (command === "status") result = await consumeStatus(base);
  else if (command === "revoke") result = await consumeRevoke({ ...base, reason: take("--reason", "user revoked"), revokedBy: take("--revoked-by", "desktop-user") });
  else if (command === "ingest") {
    const file = take("--file", "-");
    const payload = JSON.parse(file === "-" ? fs.readFileSync(0, "utf8") : fs.readFileSync(file, "utf8"));
    result = await consumeUsage({ ...base, payload, kind: take("--kind", "codex"), route: take("--route", "direct"), mode });
  } else fail("usage: shared-lane.mjs verify|entitlement|consent|grant|status|revoke|ingest [options]");
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result?.allowed === false || result?.status === "denied" || result?.status === "expired") process.exitCode = 3;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    process.stderr.write(`${JSON.stringify({ error: error.message, detail: error.detail || null }, null, 2)}\n`);
    process.exit(1);
  });
}
