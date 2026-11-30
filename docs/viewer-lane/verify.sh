#!/usr/bin/env bash
# Re-run the local viewer + tagged-tessellation evidence checks.
# Requires: a Transmog server with /api/mesh and a Files/Loam VFS on FILE_ROOT.
set -euo pipefail
ROOT="${ROOT:-http://127.0.0.1:48913}"
VIEWER="${VIEWER:-$ROOT/spore}"
FILE_ROOT="${FILE_ROOT:-http://127.0.0.1:48912}"
CHROME="${CHROME:-/Users/ajmwagar/Library/Caches/ms-playwright/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing}"
PROFILE="$(mktemp -d)"
trap 'rm -rf "$PROFILE"' EXIT

api=$ROOT/api/mesh
curl -fsS "$VIEWER/parts.json" >/tmp/viewer-parts.json
jq -e '.parts | map(.id) | index("sample-step-1") != null' /tmp/viewer-parts.json >/dev/null
curl -fsS "$api?part=sample-step-1&deflection=0.02&max_triangles=1500000" >/tmp/viewer-mesh.json
jq -e '
  .source_kind == "brep" and
  .tessellator_version == "transmog-display-tagged-v1" and
  (.triangles > 1000) and
  ((.face_of_triangle | length) == .triangles) and
  ((.face_of_triangle | unique | length) > 1) and
  (.source_sha256 | length == 64)
' /tmp/viewer-mesh.json >/dev/null
curl -sS "$api?part=sample-step-1&deflection=0.02&max_triangles=1" >/tmp/viewer-budget.txt || true
grep -q 'exceeds the requested maximum' /tmp/viewer-budget.txt
curl -fsS "$FILE_ROOT/api/vfs/read?path=liftpin.json&desktop=personal" >/tmp/viewer-files.json
jq -e '.path == "personal/transmog-viewer/liftpin.json" and .version == 1' /tmp/viewer-files.json >/dev/null

dom=$("$CHROME" --headless=new --no-sandbox --disable-dev-shm-usage --user-data-dir="$PROFILE" \
  --no-first-run --enable-unsafe-swiftshader --use-gl=angle --use-angle=swiftshader \
  --enable-webgl --virtual-time-budget=12000 --dump-dom "$VIEWER/?part=sample-step-1&quality=high&face=3" 2>/dev/null)
grep -q 'refined ·' <<<"$dom"
grep -q 'Face 3' <<<"$dom"
grep -q 'exact B-rep face' <<<"$dom"
grep -q '15,726' <<<"$dom"

labels=$("$CHROME" --headless=new --no-sandbox --disable-dev-shm-usage --user-data-dir="$PROFILE" \
  --no-first-run --enable-unsafe-swiftshader --use-gl=angle --use-angle=swiftshader \
  --enable-webgl --virtual-time-budget=8000 --dump-dom "$VIEWER/?data=./brep-scene.json&select=0" 2>/dev/null)
grep -q 'exact B-rep face(s) 18, 19, 23' <<<"$labels"
grep -q 'labels only' <<<"$labels"

files=$("$CHROME" --headless=new --no-sandbox --disable-dev-shm-usage --user-data-dir="$PROFILE" \
  --no-first-run --enable-unsafe-swiftshader --use-gl=angle --use-angle=swiftshader \
  --enable-webgl --virtual-time-budget=6000 --dump-dom "$FILE_ROOT/?file=liftpin.json&version=1" 2>/dev/null)
grep -q 'personal/transmog-viewer/liftpin.json v1' <<<"$files"
grep -q 'mesh input · base resolution only' <<<"$files"
echo "viewer evidence ok: tagged B-rep tags + budget refusal + exact face highlight + labels-only + Files VFS open"
