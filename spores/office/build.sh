#!/usr/bin/env bash
# Build the pinned office Spores. Upstream source/WASM is fetched, never committed.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
mode="${1:-build}"
case "$mode" in
  build|--check) ;;
  *) echo "usage: $0 [build|--check]" >&2; exit 2 ;;
esac

opendoc_commit=106345bc5d5f2ac370d2ad4eafa360400911b759
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

echo "==> OpenDoc $opendoc_commit"
git clone --quiet --filter=blob:none --no-checkout https://github.com/CasualOffice/opendoc.git "$work/opendoc"
git -C "$work/opendoc" checkout --quiet "$opendoc_commit"
for file in editor_file_open.mjs editor_save.mjs save_formats.mjs; do
  cp "$here/docs/host-patch/$file" "$work/opendoc/webapp/src/$file"
done
git -C "$work/opendoc" diff --stat -- webapp/src/editor_file_open.mjs \
  webapp/src/editor_save.mjs webapp/src/save_formats.mjs
echo "host patch applied: editor_file_open.mjs editor_save.mjs save_formats.mjs"

if [[ "$mode" == "--check" ]]; then
  echo "==> Sheets host package lock"
  (cd "$here/sheets/host" && npm ci --ignore-scripts --package-lock-only >/dev/null)
  echo "check ok"
  exit 0
fi

command -v wasm-pack >/dev/null || {
  echo "build.sh: wasm-pack is required for the pinned OpenDoc build" >&2
  exit 1
}
echo "==> Build OpenDoc webapp"
(cd "$work/opendoc/webapp" && ./build.sh)
python3 "$work/opendoc/webapp/stamp-assets.py" "$work/opendoc/webapp" 106345bc5d5f

echo "==> Stage Docs package"
rm -rf "$here/docs/web"
mkdir -p "$here/docs/web"
cp -R "$work/opendoc/webapp/src" "$work/opendoc/webapp/assets" \
  "$work/opendoc/webapp/pkg" "$work/opendoc/webapp/pkg-pdf" \
  "$work/opendoc/webapp/dict" "$work/opendoc/webapp/locales" "$here/docs/web/"
cp "$work/opendoc/webapp/editor.html" "$here/docs/web/index.html"
cp "$work/opendoc/webapp/editor.html" "$work/opendoc/webapp/opendoc-mark.svg" \
  "$work/opendoc/webapp/apple-touch-icon.png" "$work/opendoc/webapp/site.webmanifest" \
  "$work/opendoc/webapp/demo.docx" "$work/opendoc/webapp/sample.docx" "$here/docs/web/"

echo "==> Build Sheets host"
(cd "$here/sheets/host" && npm ci --ignore-scripts && npm run build)
rm -rf "$here/sheets/web"
cp -R "$here/sheets/host/dist" "$here/sheets/web"

echo "built: $here/docs/web and $here/sheets/web"
