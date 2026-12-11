#!/usr/bin/env bash
# Disposable qualification for the managed Codex Spore. No provider login,
# credential read, global config write, production service, or promotion.
set -euo pipefail
ROOT_DIR=$(cd "$(dirname "$0")/../.." && pwd)
OUT="$ROOT_DIR/receipts/codex-spore/qualification"
M="$ROOT_DIR/tools/codex-spore/fpl-codex-spore.mjs"
B="$ROOT_DIR/tools/codex-spore/codex-acp-bridge.mjs"
MOCK="$ROOT_DIR/fixtures/codex-spore/mock-acp-agent.mjs"
L=${FPL_LOAM:-/home/ajmwagar/loam-live-activation/target/release/loam}
V=${FPL_VFS:-$HOME/.local/bin/fungos-vfs}
OFFICIAL=${FPL_CODEX_ACP:-/home/ajmwagar/.cache/agora-tmp-relocated/20261208/sqs/opt/acp/node_modules/.bin/codex-acp}
CODEX=${FPL_CODEX_CLI:-/home/ajmwagar/.cache/agora-tmp-relocated/20261208/sqs/opt/acp/node_modules/.bin/codex}
SHARED=${FPL_MANAGED_HARNESSES_ROOT:-/home/ajmwagar/work/fpl-managed-harnesses-consent-1209}
BASE=$(mktemp -d /tmp/fpl-codex-qual.XXXXXX)
SHARED_ARGS=()
if [ -d "$SHARED" ]; then SHARED_ARGS=(--shared-root "$SHARED"); fi
MOCK_PORT=${FPL_CODEX_MOCK_PORT:-48931}
OFFICIAL_PORT=${FPL_CODEX_OFFICIAL_PORT:-48932}
mkdir -p "$OUT" "$BASE/cas" "$BASE/alpha" "$BASE/beta" "$BASE/official" "$BASE/repo"
cleanup() {
  for pidfile in "$BASE"/*.pid; do
    [ -f "$pidfile" ] && kill "$(cat "$pidfile")" 2>/dev/null || true
  done
}
trap cleanup EXIT
echo "$BASE" > "$OUT/base-path.txt"
rm -f "$OUT"/*.json "$OUT"/*.txt "$OUT"/*.out "$OUT"/*.err "$OUT"/*.log 2>/dev/null || true

node "$M" install --desktop-root "$BASE/alpha" --desktop-id alpha --cas "$BASE/cas" --loam "$L" --vfs "$V" --codex-acp "$MOCK" --codex-cli "$CODEX" --port "$MOCK_PORT" --adapter-version "fixture" --codex-version "fixture" "${SHARED_ARGS[@]}" > "$OUT/alpha-install.json" 2> "$OUT/alpha-install.err"
node "$M" install --desktop-root "$BASE/beta" --desktop-id beta --cas "$BASE/cas" --loam "$L" --vfs "$V" --codex-acp "$MOCK" --codex-cli "$CODEX" --port "$MOCK_PORT" --adapter-version "fixture" --codex-version "fixture" "${SHARED_ARGS[@]}" > "$OUT/beta-install.json" 2> "$OUT/beta-install.err"
FUNGOS_VFS_CAS="$BASE/cas" "$V" --root "$BASE/alpha/vfs" get spores/installs/alpha/codex.json > "$OUT/alpha-profile.json"
FUNGOS_VFS_CAS="$BASE/cas" "$V" --root "$BASE/alpha/vfs" get agents/codex-acp.json > "$OUT/alpha-acp.json"
set +e
FUNGOS_VFS_CAS="$BASE/cas" "$V" --root "$BASE/alpha/vfs" get agents/acp.json > "$OUT/alpha-shared-acp.out" 2> "$OUT/alpha-shared-acp.err"
echo $? > "$OUT/alpha-shared-acp.status"
set -e

node "$M" mock-login --desktop-root "$BASE/alpha" --desktop-id alpha --cas "$BASE/cas" --loam "$L" --vfs "$V" --mock > "$OUT/alpha-mock-login.json" 2> "$OUT/alpha-mock-login.err"
set +e
node "$M" login --desktop-root "$BASE/alpha" --desktop-id alpha --cas "$BASE/cas" --loam "$L" --vfs "$V" > "$OUT/alpha-login-consent.json" 2> "$OUT/alpha-login-consent.err"
echo $? > "$OUT/alpha-login-consent.status"
node "$M" siwc --desktop-root "$BASE/alpha" --desktop-id alpha --cas "$BASE/cas" --loam "$L" --vfs "$V" > "$OUT/alpha-siwc-consent.json" 2> "$OUT/alpha-siwc-consent.err"
echo $? > "$OUT/alpha-siwc-consent.status"
set -e
[ ! -e "$BASE/beta/home/codex/auth-state.json" ]
if [ -d "$SHARED" ]; then
  REQUEST_ID=$(python3 -c 'import json; print((json.load(open("'"$OUT"'/alpha-login-consent.json")).get("shared_lane") or {}).get("request_id") or "")')
  if [ -n "$REQUEST_ID" ]; then
    node "$ROOT_DIR/tools/codex-spore/shared-lane.mjs" grant --shared-root "$SHARED" --desktop-root "$BASE/alpha" --desktop-id alpha --vfs "$V" --cas "$BASE/cas" --request "$REQUEST_ID" --decision allow > "$OUT/alpha-shared-grant.json" 2> "$OUT/alpha-shared-grant.err"
    node "$M" status --desktop-root "$BASE/alpha" --desktop-id alpha --cas "$BASE/cas" --loam "$L" --vfs "$V" "${SHARED_ARGS[@]}" > "$OUT/alpha-status-shared.json" 2> "$OUT/alpha-status-shared.err"
    node "$ROOT_DIR/tools/codex-spore/shared-lane.mjs" revoke --shared-root "$SHARED" --desktop-root "$BASE/alpha" --desktop-id alpha --vfs "$V" --cas "$BASE/cas" --reason "disposable canary revoke" > "$OUT/alpha-shared-revoke.json" 2> "$OUT/alpha-shared-revoke.err"
    node "$M" status --desktop-root "$BASE/alpha" --desktop-id alpha --cas "$BASE/cas" --loam "$L" --vfs "$V" "${SHARED_ARGS[@]}" > "$OUT/alpha-status-shared-revoked.json" 2> "$OUT/alpha-status-shared-revoked.err"
  fi
fi

node "$B" --agent "$MOCK" --codex-home "$BASE/alpha/home/codex" --port "$MOCK_PORT" --desktop-id alpha --receipts "$BASE/alpha/receipts/codex" --model mock-codex --adapter-version "fixture" --codex-version "fixture" > "$OUT/mock-bridge.out" 2> "$OUT/mock-bridge.err" &
echo $! > "$BASE/mock-bridge.pid"
for _ in $(seq 1 80); do curl -fsS "http://127.0.0.1:$MOCK_PORT/health" > "$OUT/mock-health.json" 2>/dev/null && break; sleep 0.1; done

FUNGOS_VFS_CAS="$BASE/cas" "$L" run --root "$BASE/alpha/spores" --vfs-root "$BASE/alpha/vfs" --http-allow "http://127.0.0.1:$MOCK_PORT" codex-agents agents > "$OUT/alpha-agents.json" 2> "$OUT/alpha-agents.err"
FUNGOS_VFS_CAS="$BASE/cas" "$L" run --root "$BASE/alpha/spores" --vfs-root "$BASE/alpha/vfs" --http-allow "http://127.0.0.1:$MOCK_PORT" codex-agents create "$BASE/repo" alpha-demo "hello spore canary" > "$OUT/alpha-create.json" 2> "$OUT/alpha-create.err"
ID=$(python3 -c 'import json; print(json.load(open("'"$OUT"'/alpha-create.json"))["agentId"])')
FUNGOS_VFS_CAS="$BASE/cas" "$L" run --root "$BASE/alpha/spores" --vfs-root "$BASE/alpha/vfs" --http-allow "http://127.0.0.1:$MOCK_PORT" codex-agents prompt "$ID" "second real prompt" > "$OUT/alpha-prompt.json" 2> "$OUT/alpha-prompt.err"
FUNGOS_VFS_CAS="$BASE/cas" "$L" run --root "$BASE/alpha/spores" --vfs-root "$BASE/alpha/vfs" --http-allow "http://127.0.0.1:$MOCK_PORT" codex-agents status "$ID" > "$OUT/alpha-status.json" 2> "$OUT/alpha-status.err"
FUNGOS_VFS_CAS="$BASE/cas" "$L" run --root "$BASE/alpha/spores" --vfs-root "$BASE/alpha/vfs" --http-allow "http://127.0.0.1:$MOCK_PORT" codex-agents transcript "$ID" 10 > "$OUT/alpha-transcript.json" 2> "$OUT/alpha-transcript.err"
FUNGOS_VFS_CAS="$BASE/cas" "$L" run --root "$BASE/alpha/spores" --vfs-root "$BASE/alpha/vfs" --http-allow "http://127.0.0.1:$MOCK_PORT" codex-agents prompt "$ID" "request permission" > "$OUT/alpha-permission.json" 2> "$OUT/alpha-permission.err" || true
FUNGOS_VFS_CAS="$BASE/cas" "$L" run --root "$BASE/alpha/spores" --vfs-root "$BASE/alpha/vfs" --http-allow "http://127.0.0.1:$MOCK_PORT" codex-agents prompt "$ID" "slow turn" > "$OUT/alpha-slow.json" 2> "$OUT/alpha-slow.err" &
SLOW=$!
sleep 0.2
FUNGOS_VFS_CAS="$BASE/cas" "$L" run --root "$BASE/alpha/spores" --vfs-root "$BASE/alpha/vfs" --http-allow "http://127.0.0.1:$MOCK_PORT" codex-agents interrupt "$ID" > "$OUT/alpha-interrupt.json" 2> "$OUT/alpha-interrupt.err"
wait "$SLOW" || true
FUNGOS_VFS_CAS="$BASE/cas" "$L" run --root "$BASE/alpha/spores" --vfs-root "$BASE/alpha/vfs" --http-allow "http://127.0.0.1:$MOCK_PORT" codex-agents status "$ID" > "$OUT/alpha-status-after-cancel.json" 2> "$OUT/alpha-status-after-cancel.err"
cp "$BASE/alpha/receipts/codex/usage.jsonl" "$OUT/usage.jsonl"
python3 - "$OUT/usage.jsonl" > "$OUT/usage-check.json" <<'PY'
import json,sys
rows=[json.loads(line) for line in open(sys.argv[1]) if line.strip()]
bad=[]
for row in rows:
    if row.get("schema")!="fpl.codex.usage.receipt@1": bad.append("schema")
    if row.get("content")!="omitted": bad.append("content")
    if any(k in row for k in ("prompt","response","text","authorization","access_token")): bad.append("content-field")
    if "hello spore canary" in json.dumps(row) or "second real prompt" in json.dumps(row): bad.append("prompt-leak")
print(json.dumps({"schema":"fpl.codex.usage-check@1","records":len(rows),"bad":bad,"content":"omitted"},indent=2))
PY
kill "$(cat "$BASE/mock-bridge.pid")" 2>/dev/null || true

node "$ROOT_DIR/tests/codex-spore/bridge.test.mjs" > "$OUT/bridge-test.txt" 2> "$OUT/bridge-test.err"
node "$ROOT_DIR/tests/codex-spore/manager.test.mjs" > "$OUT/manager-test.txt" 2> "$OUT/manager-test.err"
node "$ROOT_DIR/tests/codex-spore/projection.test.mjs" > "$OUT/projection-test.txt" 2> "$OUT/projection-test.err"
if [ -d "$SHARED" ]; then
  FPL_MANAGED_HARNESSES_ROOT="$SHARED" node "$ROOT_DIR/tests/codex-spore/shared-lane.test.mjs" > "$OUT/shared-lane-test.txt" 2> "$OUT/shared-lane-test.err"
else
  echo 'shared lane test skipped: shared root absent' > "$OUT/shared-lane-test.txt"
fi
node "$ROOT_DIR/tests/codex-spore/mcp-projection.test.mjs" > "$OUT/mcp-projection-test.txt" 2> "$OUT/mcp-projection-test.err"
if [ -S "${FPL_MCP_IMAGE_SOCKET:-/home/ajmwagar/work/mcp-control-candidate-1211/loamd3.sock}" ]; then
  "$ROOT_DIR/tools/codex-spore/qualify-mcp.sh" > "$OUT/mcp-canary.txt" 2> "$OUT/mcp-canary.err" || true
fi

# Real official adapter, initialize/session/list only. No login is attempted.
if [ -f "$OFFICIAL" ]; then
  node "$M" install --desktop-root "$BASE/official" --desktop-id official --cas "$BASE/cas" --loam "$L" --vfs "$V" --codex-acp "$OFFICIAL" --codex-cli "$CODEX" --port "$OFFICIAL_PORT" > "$OUT/official-install.json" 2> "$OUT/official-install.err"
  node "$B" --agent "$OFFICIAL" --codex-home "$BASE/official/home/codex" --port "$OFFICIAL_PORT" --desktop-id official --receipts "$BASE/official/receipts/codex" --model codex > "$OUT/official-bridge.out" 2> "$OUT/official-bridge.err" &
  echo $! > "$BASE/official-bridge.pid"
  for _ in $(seq 1 150); do curl -fsS "http://127.0.0.1:$OFFICIAL_PORT/health" > "$OUT/official-health.json" 2>/dev/null && break; sleep 0.1; done
  FUNGOS_VFS_CAS="$BASE/cas" "$L" run --root "$BASE/official/spores" --vfs-root "$BASE/official/vfs" --http-allow "http://127.0.0.1:$OFFICIAL_PORT" codex-agents agents > "$OUT/official-agents.json" 2> "$OUT/official-agents.err"
  node "$ROOT_DIR/tests/codex-spore/official-adapter.test.mjs" > "$OUT/official-test.txt" 2> "$OUT/official-test.err"
  kill "$(cat "$BASE/official-bridge.pid")" 2>/dev/null || true
else
  echo '{"skipped":"official adapter not installed"}' > "$OUT/official-test.json"
fi

printf 'user work survives\n' > "$BASE/user-work.txt"
FUNGOS_VFS_CAS="$BASE/cas" "$V" --root "$BASE/alpha/vfs" put "$BASE/user-work.txt" projects/alpha/keep.txt > /dev/null
node "$M" uninstall --desktop-root "$BASE/alpha" --desktop-id alpha --cas "$BASE/cas" --loam "$L" --vfs "$V" > "$OUT/alpha-uninstall.json" 2> "$OUT/alpha-uninstall.err"
FUNGOS_VFS_CAS="$BASE/cas" "$V" --root "$BASE/alpha/vfs" get projects/alpha/keep.txt > "$OUT/alpha-work-after-uninstall.txt"
set +e
FUNGOS_VFS_CAS="$BASE/cas" "$V" --root "$BASE/alpha/vfs" get spores/installs/alpha/codex.json > "$OUT/alpha-profile-after-uninstall.out" 2> "$OUT/alpha-profile-after-uninstall.err"
echo $? > "$OUT/alpha-profile-after-uninstall.status"
set -e
FUNGOS_VFS_CAS="$BASE/cas" "$L" status --root "$BASE/alpha/spores" --json > "$OUT/alpha-status-after-uninstall.json"

python3 - "$OUT" <<'PY'
import hashlib,json,os,pathlib,sys
out=pathlib.Path(sys.argv[1])
def load(name,default=None):
    try: return json.load(open(out/name))
    except Exception: return default
alpha=load("alpha-profile.json",{})
beta=load("beta-install.json",{}).get("profile",{})
install=load("alpha-install.json",{})
created=load("alpha-create.json",{})
status=load("alpha-status.json",{})
after_cancel=load("alpha-status-after-cancel.json",{})
transcript=load("alpha-transcript.json",{})
usage=load("usage-check.json",{})
official_agents=load("official-agents.json",[])
uninstall=load("alpha-uninstall.json",{})
after=load("alpha-status-after-uninstall.json",{})
records=alpha.get("package",{}).get("package_digest")
summary={
 "schema":"fpl.codex-spore-qualification@1",
 "host":os.uname().nodename,
 "package":{
   "id":alpha.get("package",{}).get("spore_id"),
   "version":alpha.get("package",{}).get("version"),
   "package_digest":records,
   "module_sha256":hashlib.sha256(open(out.parents[2]/"spores/codex-agents/module.wasm","rb").read()).hexdigest(),
 },
 "alpha":{
   "desktop_id":"alpha",
   "package_digest":records,
   "codex_home":alpha.get("config",{}).get("codex_home"),
   "tools":alpha.get("mcp",{}).get("tool_count"),
   "auth_consent_required":alpha.get("auth",{}).get("consent_required"),
   "siwc_separate":alpha.get("auth",{}).get("modes",{}).get("siwc-app-oauth",{}).get("separate_entitlement"),
 },
 "beta":{
   "desktop_id":"beta",
   "same_package_digest":beta.get("package",{}).get("package_digest")==records,
   "distinct_codex_home":beta.get("config",{}).get("codex_home")!=alpha.get("config",{}).get("codex_home"),
 },
 "auth":{
   "mock_login":load("alpha-mock-login.json",{}),
   "login_consent_status":open(out/"alpha-login-consent.status").read().strip(),
   "siwc_consent_status":open(out/"alpha-siwc-consent.status").read().strip(),
   "shared_pi_endpoint_untouched":open(out/"alpha-shared-acp.status").read().strip()!="0",
 },
 "session":{
   "created":created,
   "status_phase":status.get("phase"),
   "usage":status.get("usage"),
   "transcript_turns":len(transcript.get("turns",[])),
   "permission_denied":load("alpha-permission.json",{}).get("stopReason"),
   "cancel_phase":after_cancel.get("phase"),
 },
 "usage":usage,
 "official_adapter":{
   "agents":len(official_agents) if isinstance(official_agents,list) else None,
   "test":open(out/"official-test.txt").read().strip() if (out/"official-test.txt").exists() else None,
 },
 "uninstall":{
   "profile_removed":open(out/"alpha-profile-after-uninstall.status").read().strip()!="0",
   "user_work_survived":open(out/"alpha-work-after-uninstall.txt").read().strip()=="user work survives",
   "package_retained":any(item.get("id")=="fpl.codex" for item in after.get("installs",[])),
 },
 "shared_lane":{
   "grant":load("alpha-shared-grant.json",{}),
   "status_granted":(load("alpha-status-shared.json",{}).get("shared_status") or {}).get("status"),
   "revoke":load("alpha-shared-revoke.json",{}),
   "status_revoked":(load("alpha-status-shared-revoked.json",{}).get("shared_status") or {}).get("status"),
 },
 "mcp":{
   "projection_test":open(out/"mcp-projection-test.txt").read().strip().splitlines()[0] if (out/"mcp-projection-test.txt").exists() else None,
   "canary":load(str(out.parents[1]/"codex-mcp/qualification/summary.json"),{}),
 },
 "tests":{
   "bridge":open(out/"bridge-test.txt").read().strip(),
   "manager":open(out/"manager-test.txt").read().strip(),
   "provider_projection":open(out/"projection-test.txt").read().strip(),
   "shared_lane":open(out/"shared-lane-test.txt").read().strip(),
   "mcp_projection":open(out/"mcp-projection-test.txt").read().strip().splitlines()[0] if (out/"mcp-projection-test.txt").exists() else None,
 },
}
(out/"summary.json").write_text(json.dumps(summary,indent=2)+"\n")
print(json.dumps(summary,indent=2))
PY
