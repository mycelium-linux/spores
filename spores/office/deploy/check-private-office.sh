#!/usr/bin/env bash
# Actual private-canary storage check. It uses the live .myc routes and a
# temporary copy; it does not publish, authenticate a public user, or touch the
# existing benign documents.
set -euo pipefail
docs="${DOCS_URL:-https://docs.myc}"
sheets="${SHEETS_URL:-https://sheets.myc}"
tmp="$(mktemp -d)"
created=()
cleanup() {
  for path in "${created[@]:-}"; do
    curl -skS -X DELETE "$docs/api/vfs/remove?path=$path" >/dev/null 2>&1 || true
    curl -skS -X DELETE "$sheets/api/vfs/remove?path=$path" >/dev/null 2>&1 || true
  done
  rm -rf "$tmp"
}
trap cleanup EXIT

check_html() {
  local url="$1" needle="$2" file="$tmp/html-$3"
  curl -skS -f -m 15 "$url" -o "$file"
  grep -q "$needle" "$file" || { echo "missing $needle at $url" >&2; exit 1; }
}
check_html "$docs/" "OpenDoc" docs
check_html "$sheets/" "assets/index-" sheets

for kind in docx xlsx; do
  if [[ "$kind" == docx ]]; then base="$docs"; name="benign.docx"; path="office-check-$kind-$$.docx"; else base="$sheets"; name="benign.xlsx"; path="office-check-$kind-$$.xlsx"; fi
  curl -skS -f -m 20 "$base/api/vfs/raw?path=$name" -o "$tmp/$name"
  before="$(shasum -a 256 "$tmp/$name" | awk '{print $1}')"
  created+=("$path")
  created_json="$(curl -skS -X PUT -H 'Content-Type: application/octet-stream' \
    --data-binary "@$tmp/$name" "$base/api/vfs/write?path=$path")"
  version="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["version"])' <<<"$created_json")"
  curl -skS -f -m 20 "$base/api/vfs/raw?path=$path" -o "$tmp/read-$kind"
  after="$(shasum -a 256 "$tmp/read-$kind" | awk '{print $1}')"
  [[ "$before" == "$after" ]] || { echo "$kind roundtrip hash mismatch" >&2; exit 1; }
  next_json="$(curl -skS -X PUT -H 'Content-Type: application/octet-stream' \
    --data-binary "@$tmp/$name" "$base/api/vfs/write?path=$path&expected_version=$version")"
  next_version="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["version"])' <<<"$next_json")"
  stale_code="$(curl -skS -o "$tmp/stale-$kind" -w '%{http_code}' -X PUT \
    -H 'Content-Type: application/octet-stream' --data-binary "@$tmp/$name" \
    "$base/api/vfs/write?path=$path&expected_version=$version")"
  [[ "$stale_code" == "409" ]] || { echo "$kind stale write returned $stale_code, expected 409" >&2; exit 1; }
  printf '%s %s version=%s->%s stale=%s hash=%s\n' "$kind" "$path" "$version" "$next_version" "$stale_code" "$before"
done
