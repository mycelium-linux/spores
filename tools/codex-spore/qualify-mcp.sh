#!/usr/bin/env bash
# Disposable Codex MCP projection canary against an existing scoped live image.
# No global config, provider login, credential read, or blanket grant.
set -euo pipefail
ROOT_DIR=$(cd "$(dirname "$0")/../.." && pwd)
OUT="$ROOT_DIR/receipts/codex-mcp/qualification"
LOAMD=${FPL_LOAMD:-/home/ajmwagar/work/loam-image-service-1211/target/debug/loamd}
LOAM_MCP=${FPL_LOAM_MCP:-/home/ajmwagar/work/loam-wit-mcp-1207/target/debug/loam-mcp}
CODEX=${FPL_CODEX_CLI:-/home/ajmwagar/.cache/agora-tmp-relocated/20261208/sqs/opt/acp/node_modules/.bin/codex}
SOCKET=${FPL_MCP_IMAGE_SOCKET:-/home/ajmwagar/work/mcp-control-candidate-1211/loamd3.sock}
IMAGE=${FPL_MCP_IMAGE_ID:-b}
ACTOR=${FPL_MCP_ACTOR:-avery@fpl.dev}
DESKTOP=${FPL_MCP_DESKTOP:-fpl}
BASE=$(mktemp -d /tmp/fpl-codex-mcp.XXXXXX)
mkdir -p "$OUT" "$BASE/codex-home" "$BASE/fake-home"
rm -f "$OUT"/*.json "$OUT"/*.txt "$OUT"/*.jsonl "$OUT"/*.toml 2>/dev/null || true
echo "$BASE" > "$OUT/base-path.txt"
[ -S "$SOCKET" ] || { echo '{"status":"skipped","reason":"no scoped live image socket"}' > "$OUT/summary.json"; exit 0; }
[ -x "$LOAMD" ] && [ -x "$LOAM_MCP" ] && [ -x "$CODEX" ] || { echo '{"status":"skipped","reason":"missing Loam/Codex executable"}' > "$OUT/summary.json"; exit 0; }

cat > "$BASE/policy.json" <<JSON
{
  "schema_version": 1,
  "principals": { "$ACTOR": ["$DESKTOP"] },
  "exports": [
    {"interface": "demo:vfs-shot/shot@0.1.0", "function": "take", "effect": "read", "content": "image", "mime_type": "image/png", "max_bytes": 65536}
  ]
}
JSON

"$LOAMD" image exports "$IMAGE" --policy "$BASE/policy.json" --actor "$ACTOR" --desktop "$DESKTOP" --socket "$SOCKET" > "$OUT/exports.json" 2> "$OUT/exports.err"
python3 - "$OUT/exports.json" "$BASE/grant.json" "$BASE/policy.json" "$SOCKET" "$IMAGE" "$ACTOR" "$DESKTOP" "$LOAM_MCP" <<'PY'
import json,sys
exports_file, grant_file, policy, socket, image, actor, desktop, loam_mcp = sys.argv[1:]
exports=json.load(open(exports_file))
tools=[tool["name"] for tool in exports.get("data",{}).get("interface_catalog",[])]
if not tools: raise SystemExit("canonical WIT projection returned no tools")
grant={
 "schema":"fpl.codex.desktop-mcp-grant.v1",
 "desktop_id":"alpha",
 "principal":{"actor":actor},
 "desktop":desktop,
 "image_id":image,
 "image_socket":socket,
 "policy":policy,
 "loam_mcp":loam_mcp,
 "allowed_tools":tools,
 "startup_timeout_sec":15,
 "tool_timeout_sec":60,
}
open(grant_file,'w').write(json.dumps(grant,indent=2)+'\n')
PY

node "$ROOT_DIR/tools/codex-spore/mcp-projection.mjs" project --grant "$BASE/grant.json" --exports "$OUT/exports.json" --output "$OUT/projection.json"
node "$ROOT_DIR/tools/codex-spore/mcp-projection.mjs" verify --grant "$BASE/grant.json" --output "$OUT/projection.json" > "$OUT/projection-verify.json"

python3 - "$OUT/projection.json" "$OUT/loam-mcp-transcript.json" "$OUT/loam-mcp-call.json" <<'PY'
import hashlib,json,subprocess,sys
projection_file, transcript_file, call_file = sys.argv[1:]
projection=json.load(open(projection_file))
server=projection["server"]
requests=[
 {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"codex-mcp-canary","version":"0"}}},
 {"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}},
 {"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":projection["tools"][0]["name"],"arguments":{}}},
]
proc=subprocess.run([server["command"],*server["args"]],input="\n".join(json.dumps(r) for r in requests)+"\n",text=True,capture_output=True,timeout=45)
if proc.returncode != 0:
    raise SystemExit(f"loam-mcp exited {proc.returncode}: {proc.stderr[:1000]}")
responses={}
for line in proc.stdout.splitlines():
    try: value=json.loads(line)
    except: continue
    if value.get("id") is not None: responses[str(value["id"])]=value
if "2" not in responses or "3" not in responses:
    raise SystemExit("loam-mcp did not answer tools/list and tools/call")
tools=responses["2"].get("result",{}).get("tools",[])
call=responses["3"]
open(transcript_file,'w').write(json.dumps({"tools":tools,"initialized":responses.get("1")},indent=2)+"\n")
content=call.get("result",{}).get("content",[])
image_part=next((part for part in content if part.get("type")=="image"),None)
if not image_part:
    raise SystemExit(f"tools/call returned no image: {json.dumps(call)[:2000]}")
data=image_part.get("data","")
raw=__import__('base64').b64decode(data)
if not raw.startswith(b"\x89PNG\r\n\x1a\n"):
    raise SystemExit("tools/call returned non-PNG bytes")
summary={
 "schema":"fpl.codex.mcp-tool-call@1",
 "tool":projection["tools"][0]["name"],
 "mime_type":image_part.get("mimeType"),
 "image_bytes":len(raw),
 "image_sha256":hashlib.sha256(raw).hexdigest(),
 "catalog_digest":projection["catalog_digest"],
 "content_omitted":True,
}
open(call_file,'w').write(json.dumps(summary,indent=2)+"\n")
PY

python3 - "$OUT/projection.json" "$BASE/codex-home/config.toml" <<'PY'
import json,sys
projection=json.load(open(sys.argv[1]))
server=projection["server"]
def q(value): return json.dumps(value)
lines=["[mcp_servers.fpl-codex-live-image]",f"command = {q(server['command'])}",f"args = [{', '.join(q(x) for x in server['args'])}]",f"enabled_tools = [{', '.join(q(x) for x in server['enabled_tools'])}]",f"disabled_tools = []",f"startup_timeout_sec = {server['startup_timeout_sec']}",f"tool_timeout_sec = {server['tool_timeout_sec']}",""]
open(sys.argv[2],'w').write("\n".join(lines))
PY
CODEX_HOME="$BASE/codex-home" HOME="$BASE/fake-home" "$CODEX" mcp list --json > "$OUT/codex-mcp-list.json" 2> "$OUT/codex-mcp-list.err"

python3 - "$OUT" "$BASE" <<'PY'
import json,pathlib,sys
out=pathlib.Path(sys.argv[1]); base=pathlib.Path(sys.argv[2])
load=lambda name: json.load(open(out/name))
projection=load("projection.json")
call=load("loam-mcp-call.json")
tools=load("loam-mcp-transcript.json").get("tools",[])
codex=load("codex-mcp-list.json")
recognized=False
if isinstance(codex,list):
    recognized=any(row.get("name")=="fpl-codex-live-image" for row in codex)
elif isinstance(codex,dict):
    servers=codex.get("mcp_servers", codex.get("servers", codex))
    if isinstance(servers,list):
        recognized=any(row.get("name")=="fpl-codex-live-image" for row in servers)
    elif isinstance(servers,dict):
        recognized="fpl-codex-live-image" in servers
summary={
 "schema":"fpl.codex.mcp-projection-canary@1",
 "status":"pass" if recognized and len(tools)==1 else "fail",
 "desktop_id":projection.get("desktop_id"),
 "principal":projection.get("principal"),
 "desktop":projection.get("desktop"),
 "image_id":projection.get("image_id"),
 "catalog_digest":projection.get("catalog_digest"),
 "projection_digest":projection.get("digest"),
 "tools":[tool.get("name") for tool in tools],
 "tool_call":call,
 "codex_config_recognized":recognized,
 "enabled_tools":projection.get("server",{}).get("enabled_tools",[]),
 "global_config_written":False,
 "credential_material":"absent",
 "base":str(base),
}
(out/"summary.json").write_text(json.dumps(summary,indent=2)+"\n")
print(json.dumps(summary,indent=2))
PY
