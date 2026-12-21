#!/bin/sh
# Fixture for the Hydranos adapters: no network, no container daemon, no
# Hydranos. Dry-run verbs prove request shaping and passkey redaction;
# an offline commit proves VFS provenance, hashing and idempotence.
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
ACQUIRE="$ROOT/tools/hydranos-acquire.sh"
SERVICE="$ROOT/tools/hydranos-service.sh"
HASH=0123456789abcdef0123456789abcdef01234567
TMP=$(mktemp -d "${TMPDIR:-/tmp}/hydranos-fixture.XXXXXX")
trap 'rm -rf "$TMP"' EXIT HUP INT TERM
export HYDRANOS_STATE_DIR="$TMP/state"
export HYDRANOS_DATA_DIR="$TMP/data"
export HYDRANOS_CONFIG="$TMP/no-such-config.toml"
unset HYDRANOS_API_KEY || true

fail() { printf 'fixture: FAIL: %s\n' "$*" >&2; exit 1; }
contains() {
  case "$1" in
    *"$2"*) ;;
    *) fail "expected to contain [$2], got: $1" ;;
  esac
}
not_contains() {
  case "$1" in
    *"$2"*) fail "expected NOT to contain [$2], got: $1" ;;
    *) ;;
  esac
}

# --- service plan: pinned digest, loopback UI, both BitTorrent ports -------
plan=$(sh "$SERVICE" plan --home "$TMP/home")
contains "$plan" "ghcr.io/kheopsian/hydranos@sha256:3f760b62f986bc593930ac0f375891eef6d44cba25dbeb62ae4fe526675d90cc"
contains "$plan" "127.0.0.1:8199:8199"
contains "$plan" "16171:16171/tcp"
contains "$plan" "16172:16172/udp"
contains "$plan" "$TMP/home/config:/config"
contains "$plan" "$TMP/home/data:/data"
[ ! -e "$TMP/home" ] || fail "plan must not create directories"

# --- acquire.add dry-run: magnet shaped, passkey stripped ------------------
magnet="magnet:?xt=urn:btih:$HASH&dn=Example&tr=https%3A%2F%2Ftracker.example%2Fannounce%3Fpasskey%3DSECRET123"
out=$(sh "$ACQUIRE" acquire.add "$magnet" --category acquire --mode hoard --dry-run)
contains "$out" '"verb": "acquire.add"'
contains "$out" "$HASH"
contains "$out" '"tracker_count": 1'
not_contains "$out" "SECRET123"
not_contains "$out" "tracker.example"

# --- acquire.list dry-run ---------------------------------------------------
out=$(sh "$ACQUIRE" acquire.list --category acquire --limit 5 --dry-run)
contains "$out" "/api/hoard/page?"
contains "$out" "category=acquire"

# --- acquire.commit offline: provenance, payload, idempotence --------------
mkdir -p "$TMP/data/Example/sub" "$TMP/vfs"
printf 'hello hydranos\n' > "$TMP/data/Example/hello.txt"
printf 'nested\n' > "$TMP/data/Example/sub/nested.txt"
out=$(sh "$ACQUIRE" acquire.commit "$HASH" --vfs-root "$TMP/vfs" \
        --content-path "$TMP/data/Example" --name Example \
        --requested-by fixture --offline)
contains "$out" '"status": "committed"'
contains "$out" '"files": 2'
dest="$TMP/vfs/hydranos/$HASH"
[ -f "$dest/payload/hello.txt" ] || fail "payload hello.txt missing"
[ -f "$dest/payload/sub/nested.txt" ] || fail "payload nested.txt missing"
[ -f "$dest/provenance.json" ] || fail "provenance.json missing"
# The seeding copy is untouched: commit copies, never moves.
[ -f "$TMP/data/Example/hello.txt" ] || fail "source payload was moved or deleted"
python3 - "$dest/provenance.json" "$HASH" <<'PY'
import hashlib, json, sys
prov = json.load(open(sys.argv[1]))
assert prov["schema"] == "fungos.hydranos.acquire-commit/1", prov
assert prov["info_hash"] == sys.argv[2], prov
assert prov["api_checked"] is False, prov
assert prov["image"].endswith(
    "sha256:3f760b62f986bc593930ac0f375891eef6d44cba25dbeb62ae4fe526675d90cc"), prov
files = {f["path"]: f for f in prov["files"]}
assert set(files) == {"hello.txt", "sub/nested.txt"}, files
assert files["hello.txt"]["sha256"] == hashlib.sha256(b"hello hydranos\n").hexdigest()
assert prov["bytes"] == sum(f["size"] for f in files.values())
PY

out=$(sh "$ACQUIRE" acquire.commit "$HASH" --vfs-root "$TMP/vfs" --offline)
contains "$out" '"status": "already-committed"'

# --- commit refuses a bad hash and a missing VFS root -----------------------
if sh "$ACQUIRE" acquire.commit not-a-hash --vfs-root "$TMP/vfs" --offline 2>/dev/null; then
  fail "commit accepted a non-hash info-hash"
fi
if HYDRANOS_VFS_ROOT= sh "$ACQUIRE" acquire.commit "$HASH" --offline 2>/dev/null; then
  fail "commit accepted a missing --vfs-root"
fi

printf 'fixture: ok (plan, acquire.add/list dry-run, acquire.commit provenance + idempotence)\n'
