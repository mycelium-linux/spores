import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const manager = path.join(root, "tools/codex-spore/fpl-codex-spore.mjs");
const loam = process.env.FPL_LOAM || "/home/ajmwagar/loam-live-activation/target/release/loam";
const vfs = process.env.FPL_VFS || path.join(os.homedir(), ".local/bin/fungos-vfs");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "fpl-codex-manager-test."));
const cas = path.join(temp, "cas");
fs.mkdirSync(cas, { recursive: true });
const alpha = path.join(temp, "alpha");
const beta = path.join(temp, "beta");

function run(args, env = {}) {
  return spawnSync(process.execPath, [manager, ...args], { encoding: "utf8", env: { ...process.env, ...env } });
}
function vfsGet(root, target) {
  return spawnSync(vfs, ["--root", root, "get", target], { encoding: "utf8", env: { ...process.env, FUNGOS_VFS_CAS: cas } });
}
function vfsPut(root, target, text) {
  const file = path.join(temp, `put-${Math.random().toString(16).slice(2)}.txt`);
  fs.writeFileSync(file, text);
  const result = spawnSync(vfs, ["--root", root, "put", file, target], { encoding: "utf8", env: { ...process.env, FUNGOS_VFS_CAS: cas } });
  assert.equal(result.status, 0, result.stderr);
  fs.unlinkSync(file);
}

try {
  const install = run(["install", "--desktop-root", alpha, "--desktop-id", "alpha", "--cas", cas, "--loam", loam, "--vfs", vfs, "--codex-acp", path.join(temp, "missing-acp"), "--codex-cli", path.join(temp, "missing-codex")]);
  assert.equal(install.status, 0, install.stderr);
  const installed = JSON.parse(install.stdout);
  assert.equal(installed.schema, "fpl.desktop-spore-install-result@1");
  assert.equal(installed.profile.package.spore_id, "fpl.codex");
  assert.equal(installed.profile.auth.consent_required, true);
  assert.equal(installed.profile.auth.executed, false);
  assert.equal(installed.profile.auth.modes["siwc-app-oauth"].separate_entitlement, true);
  assert.equal(installed.profile.mcp.tool_count, 13);
  assert.equal(installed.profile.config.codex_home, path.join(alpha, "home/codex"));

  const profile = vfsGet(path.join(alpha, "vfs"), "spores/installs/alpha/codex.json");
  assert.equal(profile.status, 0, profile.stderr);
  const record = JSON.parse(profile.stdout);
  assert.equal(record.package.spore_id, "fpl.codex");
  assert.equal(record.package.package_digest, record.package.lock_digest);

  const acp = vfsGet(path.join(alpha, "vfs"), "agents/codex-acp.json");
  assert.equal(acp.status, 0, acp.stderr);
  assert.equal(JSON.parse(acp.stdout).harness, "codex");
  const shared = vfsGet(path.join(alpha, "vfs"), "agents/acp.json");
  assert.notEqual(shared.status, 0, "Codex must not overwrite the shared Pi ACP endpoint");

  const login = run(["login", "--desktop-root", alpha, "--desktop-id", "alpha", "--cas", cas, "--loam", loam, "--vfs", vfs]);
  assert.equal(login.status, 2);
  assert.equal(JSON.parse(login.stdout).executed, false);
  assert.ok(!fs.existsSync(path.join(alpha, "home/codex/auth-state.json")));

  const siwc = run(["siwc", "--desktop-root", alpha, "--desktop-id", "alpha", "--cas", cas, "--loam", loam, "--vfs", vfs]);
  assert.equal(siwc.status, 2);
  const siwcResult = JSON.parse(siwc.stdout);
  assert.equal(siwcResult.executed, false);
  assert.match(siwcResult.reason, /separate app-owned entitlement/);

  const mock = run(["mock-login", "--desktop-root", alpha, "--desktop-id", "alpha", "--cas", cas, "--loam", loam, "--vfs", vfs, "--mock"]);
  assert.equal(mock.status, 0, mock.stderr);
  const mockState = JSON.parse(fs.readFileSync(path.join(alpha, "home/codex/auth-state.json"), "utf8"));
  assert.equal(mockState.credentials, "none");

  const betaInstall = run(["install", "--desktop-root", beta, "--desktop-id", "beta", "--cas", cas, "--loam", loam, "--vfs", vfs, "--codex-acp", path.join(temp, "missing-acp"), "--codex-cli", path.join(temp, "missing-codex")]);
  assert.equal(betaInstall.status, 0, betaInstall.stderr);
  const betaRecord = JSON.parse(betaInstall.stdout).profile;
  assert.equal(betaRecord.package.package_digest, record.package.package_digest);
  assert.notEqual(betaRecord.config.codex_home, record.config.codex_home);
  assert.ok(!fs.existsSync(path.join(beta, "home/codex/auth-state.json")));
  assert.throws(() => JSON.parse(vfsGet(path.join(beta, "vfs"), "projects/alpha/keep.txt").stdout));

  vfsPut(path.join(alpha, "vfs"), "projects/alpha/keep.txt", "user work survives\n");
  const uninstall = run(["uninstall", "--desktop-root", alpha, "--desktop-id", "alpha", "--cas", cas, "--loam", loam, "--vfs", vfs]);
  assert.equal(uninstall.status, 0, uninstall.stderr);
  const removed = vfsGet(path.join(alpha, "vfs"), "spores/installs/alpha/codex.json");
  assert.notEqual(removed.status, 0);
  const survived = vfsGet(path.join(alpha, "vfs"), "projects/alpha/keep.txt");
  assert.equal(survived.status, 0);
  assert.equal(survived.stdout, "user work survives\n");
  const status = JSON.parse(spawnSync(loam, ["status", "--root", path.join(alpha, "spores"), "--json"], { encoding: "utf8" }).stdout);
  assert.ok(status.installs.some((item) => item.id === "fpl.codex"), "package generation is retained");
  console.log("manager ok: Desktop isolation, no global endpoint overwrite, consent gate, mock login, uninstall retention");
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
