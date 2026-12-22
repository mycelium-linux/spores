#!/bin/sh
# prometheus-spool — project Loam soil:metrics Spores into Prometheus targets.
#
#   prometheus-spool.sh serve [options]
#   prometheus-spool.sh scan  [options]
#
# A Spore that declares `"soil:metrics"` and an `[http] hosts` table is a
# metrics producer. Loam serves its `/metrics` host probe behind that declared
# Host name. Prometheus cannot set a per-target Host header, so this adapter
# runs the Spore's HTTP gateway on loopback and puts a tiny socat relay in front
# of it that injects the Host header. Prometheus scrapes the relay with ordinary
# static/file_sd targets.
#
# This adapter owns no evaluator, registry or metric storage. It starts the
# existing `soil spore run --mode http` gateway, writes one file_sd JSON file
# with labels, and asks Prometheus to reload. Removing a Spore stops its
# gateway and relay and removes its target on the next reconcile.
set -eu

usage() {
  cat <<'USAGE'
usage: prometheus-spool.sh serve [options]
       prometheus-spool.sh scan  [options]

options:
  --spores-root DIR        installed Spore root (repeatable; default ~/.local/share/fungos/spores)
  --soil PATH              soil binary (default: soil on PATH)
  --state-dir DIR          adapter state, VFS and logs (default ~/.local/state/loam/prometheus-spool)
  --bind ADDR              relay address Prometheus dials (default 127.0.0.1; use host IP for bridge-networked container)
  --gateway-port-base N    first loopback gateway port (default 19600)
  --relay-port-base N      first loopback relay port (default 19700)
  --file-sd-dir DIR        directory for loam-spores.json (default ~/.local/state/loam/prometheus-spool/file_sd)
  --reload-cmd CMD         command run after target changes (default: none)
  --interval SECS          reconcile interval for serve (default 15)
  --once                   scan and print targets only

scan/--once prints one line per live Spore with soil:metrics, sorted by id.
USAGE
}

command -v awk >/dev/null 2>&1 || { echo "prometheus-spool: awk is required" >&2; exit 1; }
command -v curl >/dev/null 2>&1 || { echo "prometheus-spool: curl is required" >&2; exit 1; }

SELF=$0
case "$SELF" in
  /*) ;;
  *) SELF=$(CDPATH= cd -- "$(dirname -- "$SELF")" && pwd)/$(basename -- "$SELF") ;;
esac

relay() {
  # socat connects this process to one Prometheus scrape connection.
  # Prometheus always asks for /metrics; the request line and headers are read
  # so a client that half-closes still sees a clean response.
  host=$1
  port=$2
  trigger=${3:-}
  IFS= read -r _request_line || true
  while IFS= read -r line; do
    case "$line" in
      ''|"$(printf '\r')") break ;;
    esac
  done
  if [ -n "$trigger" ]; then
    # Let a slow probe pass finish behind the scrape; the next scrape sees the
    # updated registry. The Spore debounces repeated triggers.
    (curl -fsS -m 25 -H "Host: $host" "http://127.0.0.1:$port$trigger" >/dev/null 2>&1 || true) &
  fi
  body=$(curl -fsS -m 8 -H "Host: $host" "http://127.0.0.1:$port/metrics" 2>/dev/null || true)
  printf 'HTTP/1.1 200 OK\r\nContent-Type: text/plain; version=0.0.4; charset=utf-8\r\nConnection: close\r\n\r\n%s' "$body"
}

if [ "${1:-}" = relay ]; then
  relay "${2:?host}" "${3:?port}" "${4:-}"
  exit 0
fi

MODE=${1:-}
[ -n "$MODE" ] || { usage >&2; exit 2; }
shift || true

ROOTS=
SOIL=${SOIL:-soil}
STATE_DIR=${XDG_STATE_HOME:-$HOME/.local/state}/loam/prometheus-spool
BIND=127.0.0.1
GW_BASE=19600
RELAY_BASE=19700
FILE_SD_DIR=
RELOAD_CMD=
INTERVAL=15
ONCE=0
UNIBUS_CONFIG=${UNIBUS_CONFIG:-}
RECORDS_ROOT=${RECORDS_ROOT:-}
BRIDGE_ADDR=${BRIDGE_ADDR:-}
ALLOW_ORIGINS=
TRIGGERS=

while [ $# -gt 0 ]; do
  case "$1" in
    --spores-root) [ $# -ge 2 ] || { echo "--spores-root needs DIR" >&2; exit 2; }; ROOTS="$ROOTS$2
"; shift 2 ;;
    --soil) [ $# -ge 2 ] || { echo "--soil needs PATH" >&2; exit 2; }; SOIL=$2; shift 2 ;;
    --state-dir) [ $# -ge 2 ] || { echo "--state-dir needs DIR" >&2; exit 2; }; STATE_DIR=$2; shift 2 ;;
    --bind) [ $# -ge 2 ] || { echo "--bind needs ADDR" >&2; exit 2; }; BIND=$2; shift 2 ;;
    --gateway-port-base) [ $# -ge 2 ] || { echo "--gateway-port-base needs N" >&2; exit 2; }; GW_BASE=$2; shift 2 ;;
    --relay-port-base) [ $# -ge 2 ] || { echo "--relay-port-base needs N" >&2; exit 2; }; RELAY_BASE=$2; shift 2 ;;
    --file-sd-dir) [ $# -ge 2 ] || { echo "--file-sd-dir needs DIR" >&2; exit 2; }; FILE_SD_DIR=$2; shift 2 ;;
    --reload-cmd) [ $# -ge 2 ] || { echo "--reload-cmd needs CMD" >&2; exit 2; }; RELOAD_CMD=$2; shift 2 ;;
    --interval) [ $# -ge 2 ] || { echo "--interval needs SECS" >&2; exit 2; }; INTERVAL=$2; shift 2 ;;
    --unibus-config) [ $# -ge 2 ] || { echo "--unibus-config needs FILE" >&2; exit 2; }; UNIBUS_CONFIG=$2; shift 2 ;;
    --records-root) [ $# -ge 2 ] || { echo "--records-root needs DIR" >&2; exit 2; }; RECORDS_ROOT=$2; shift 2 ;;
    --bridge) [ $# -ge 2 ] || { echo "--bridge needs ADDR" >&2; exit 2; }; BRIDGE_ADDR=$2; shift 2 ;;
    --allow-origin) [ $# -ge 2 ] || { echo "--allow-origin needs URL" >&2; exit 2; }; ALLOW_ORIGINS="$ALLOW_ORIGINS$2
"; shift 2 ;;
    --trigger) [ $# -ge 2 ] || { echo "--trigger needs ID=PATH" >&2; exit 2; }; TRIGGERS="$TRIGGERS$2
"; shift 2 ;;
    --once) ONCE=1; shift ;;
    --help|-h) usage; exit 0 ;;
    *) echo "prometheus-spool: unknown argument $1" >&2; exit 2 ;;
  esac
done

[ -n "$ROOTS" ] || ROOTS="$HOME/.local/share/fungos/spores
"
[ -n "$FILE_SD_DIR" ] || FILE_SD_DIR="$STATE_DIR/file_sd"

manifest_value() {
  file=$1
  key=$2
  sed -n "s/^[[:space:]]*$key[[:space:]]*=[[:space:]]*\"\\([^\"]*\\)\".*/\\1/p" "$file" | head -1
}

has_metrics_grant() {
  awk '
    /^\[grants\]/ { in_grants=1; next }
    /^\[/ { in_grants=0 }
    in_grants && /"[^"]*soil:metrics[^"]*"[[:space:]]*=/ { found=1; exit }
    END { exit(found ? 0 : 1) }
  ' "$1"
}

has_module_block() {
  grep -q '^[[:space:]]*\[module\]' "$1"
}

first_http_host() {
  awk '
    /^\[http\]/ { in_http=1; next }
    /^\[/ { in_http=0 }
    in_http && /(^|[^a-z_])hosts[[:space:]]*=/ { collecting=1 }
    in_http && collecting {
      if (match($0, /"[^"]+"/)) {
        print substr($0, RSTART + 1, RLENGTH - 2)
        exit
      }
      if ($0 ~ /\]/) collecting=0
    }
  ' "$1"
}

lock_digest() {
  file=$1
  if [ -f "$file" ]; then
    awk '$1 == "digest" { print $2; exit }' "$file"
  fi
}

stop_services() {
  if [ -d "$STATE_DIR/pids" ]; then
    for pidfile in "$STATE_DIR/pids"/*.pid; do
      [ -f "$pidfile" ] || continue
      pid=$(cat "$pidfile" 2>/dev/null || true)
      if [ -n "$pid" ]; then
        pkill -P "$pid" 2>/dev/null || true
        kill "$pid" 2>/dev/null || true
      fi
      rm -f "$pidfile"
    done
  fi
}

scan_desired() {
  out=$1
  : > "$out"
  seen="$STATE_DIR/seen.$$"
  : > "$seen"
  printf '%s' "$ROOTS" | while IFS= read -r root; do
    [ -n "$root" ] || continue
    [ -d "$root" ] || continue
    for pkg in "$root"/*; do
      [ -d "$pkg" ] || continue
      manifest="$pkg/spore.toml"
      [ -f "$manifest" ] || continue
      has_metrics_grant "$manifest" || continue
      has_module_block "$manifest" || continue
      host=$(first_http_host "$manifest")
      [ -n "$host" ] || continue
      id=$(manifest_value "$manifest" id)
      [ -n "$id" ] || id=$(basename "$pkg")
      if grep -qxF "$id" "$seen" 2>/dev/null; then continue; fi
      printf '%s\n' "$id" >> "$seen"
      version=$(manifest_value "$manifest" version)
      [ -n "$version" ] || version=0.0.0
      digest=$(lock_digest "$pkg/spore.lock")
      [ -n "$digest" ] || digest=none
      printf '%s|%s|%s|%s|%s\n' "$id" "$version" "$digest" "$host" "$pkg" >> "$out"
    done
  done
  rm -f "$seen"
  sort -t '|' -k1,1 "$out" -o "$out"
}

trigger_for() {
  [ -n "$TRIGGERS" ] || return 0
  printf '%s\n' "$TRIGGERS" | while IFS='=' read -r tid tpath; do
    if [ "$tid" = "$1" ]; then
      printf '%s' "$tpath"
      break
    fi
  done
}

write_targets() {
  desired=$1
  mkdir -p "$STATE_DIR" "$FILE_SD_DIR" "$STATE_DIR/logs" "$STATE_DIR/pids" "$STATE_DIR/vfs"
  tmp="$FILE_SD_DIR/.loam-spores.json.$$"
  index=0
  {
    printf '[\n'
    first=1
    while IFS='|' read -r id version digest host pkg; do
      [ -n "$id" ] || continue
      gw_port=$((GW_BASE + index))
      relay_port=$((RELAY_BASE + index))
      if [ "$first" -eq 0 ]; then printf ',\n'; fi
      first=0
      printf '  {"targets":["%s:%s"],"labels":{"spore_id":"%s","spore_version":"%s","spore_digest":"%s","spore_host":"%s","source":"loam-spores"}}' \
        "$BIND" "$relay_port" "$id" "$version" "$digest" "$host"
      trigger=$(trigger_for "$id")
      printf '%s|%s|%s|%s|%s|%s\n' "$id" "$gw_port" "$relay_port" "$host" "$pkg" "$trigger" >> "$STATE_DIR/plan.$$"
      index=$((index + 1))
    done < "$desired"
    printf '\n]\n'
  } > "$tmp"
  mv "$tmp" "$FILE_SD_DIR/loam-spores.json"
}

start_services() {
  plan=$1
  mkdir -p "$STATE_DIR/logs" "$STATE_DIR/pids" "$STATE_DIR/vfs"
  while IFS='|' read -r id gw_port relay_port host pkg trigger; do
    [ -n "$id" ] || continue
    state="$STATE_DIR/state-$id"
    mkdir -p "$state"
    set -- --root "$STATE_DIR/vfs" spore run "$pkg" --mode http \
      --listen "127.0.0.1:$gw_port" --state "$state"
    if [ -n "$UNIBUS_CONFIG" ]; then set -- "$@" --unibus-config "$UNIBUS_CONFIG"; fi
    if [ -n "$RECORDS_ROOT" ]; then set -- "$@" --records "$RECORDS_ROOT"; fi
    if [ -n "$BRIDGE_ADDR" ]; then set -- "$@" --bridge "$BRIDGE_ADDR"; fi
    if [ -n "$ALLOW_ORIGINS" ]; then
      printf '%s\n' "$ALLOW_ORIGINS" > "$STATE_DIR/allow.$$"
      while IFS= read -r origin; do
        [ -n "$origin" ] || continue
        set -- "$@" --allow-origin "$origin"
      done < "$STATE_DIR/allow.$$"
      rm -f "$STATE_DIR/allow.$$"
    fi
    "$SOIL" "$@" > "$STATE_DIR/logs/$id.gateway.log" 2>&1 &
    echo "$!" > "$STATE_DIR/pids/$id.gateway.pid"
    n=0
    ready=0
    while [ "$n" -lt 50 ]; do
      code=$(curl -sS -m 1 -o /dev/null -w '%{http_code}' -H "Host: $host" "http://127.0.0.1:$gw_port/metrics" 2>/dev/null || true)
      if [ "$code" = 200 ]; then ready=1; break; fi
      n=$((n + 1))
      sleep 0.1
    done
    if [ "$ready" -ne 1 ]; then
      echo "prometheus-spool: $id gateway did not answer on :$gw_port (see $STATE_DIR/logs/$id.gateway.log)" >&2
      continue
    fi
    if [ -n "$trigger" ]; then
      socat "TCP-LISTEN:$relay_port,bind=$BIND,reuseaddr,fork" \
        "EXEC:$SELF relay $host $gw_port $trigger" \
        > "$STATE_DIR/logs/$id.relay.log" 2>&1 &
    else
      socat "TCP-LISTEN:$relay_port,bind=$BIND,reuseaddr,fork" \
        "EXEC:$SELF relay $host $gw_port" \
        > "$STATE_DIR/logs/$id.relay.log" 2>&1 &
    fi
    echo "$!" > "$STATE_DIR/pids/$id.relay.pid"
    echo "prometheus-spool: target $id -> $BIND:$relay_port (host $host, package $pkg)"
  done < "$plan"
}

all_pids_alive() {
  [ -d "$STATE_DIR/pids" ] || return 1
  found=0
  for pidfile in "$STATE_DIR/pids"/*.pid; do
    [ -f "$pidfile" ] || continue
    found=1
    pid=$(cat "$pidfile" 2>/dev/null || true)
    [ -n "$pid" ] || return 1
    kill -0 "$pid" 2>/dev/null || return 1
  done
  [ "$found" -eq 1 ] || return 1
  return 0
}

if [ "$MODE" = scan ] || [ "$ONCE" -eq 1 ]; then
  mkdir -p "$STATE_DIR"
  tmp=$(mktemp "${TMPDIR:-/tmp}/prometheus-spool.XXXXXX")
  scan_desired "$tmp"
  index=0
  while IFS='|' read -r id version digest host pkg; do
    [ -n "$id" ] || continue
    echo "$id $version $digest host=$host package=$pkg gateway_port=$((GW_BASE + index)) relay_port=$((RELAY_BASE + index))"
    index=$((index + 1))
  done < "$tmp"
  rm -f "$tmp"
  exit 0
fi

[ "$MODE" = serve ] || { usage >&2; exit 2; }
command -v socat >/dev/null 2>&1 || { echo "prometheus-spool: socat is required" >&2; exit 1; }

mkdir -p "$STATE_DIR" "$FILE_SD_DIR" "$STATE_DIR/logs" "$STATE_DIR/pids" "$STATE_DIR/vfs"
cleanup() {
  stop_services
  rm -f "$STATE_DIR/plan" "$STATE_DIR/signature"
}
trap cleanup EXIT
trap 'exit 0' HUP INT TERM

while :; do
  desired="$STATE_DIR/desired.$$"
  plan="$STATE_DIR/plan.$$"
  scan_desired "$desired"
  signature=$(cksum "$desired" 2>/dev/null || echo none)
  want_reload=0
  if [ ! -f "$STATE_DIR/signature" ] || [ "$signature" != "$(cat "$STATE_DIR/signature" 2>/dev/null || true)" ] || ! all_pids_alive; then
    stop_services
    rm -f "$plan"
    : > "$plan"
    # write_targets appends the runtime plan; point it at this cycle's plan.
    cp "$desired" "$STATE_DIR/desired"
    write_targets "$STATE_DIR/desired"
    start_services "$plan"
    printf '%s' "$signature" > "$STATE_DIR/signature"
    want_reload=1
    rm -f "$STATE_DIR/desired"
  fi
  rm -f "$desired"
  if [ "$want_reload" -eq 1 ] && [ -n "$RELOAD_CMD" ]; then
    sh -c "$RELOAD_CMD" >/dev/null 2>&1 || echo "prometheus-spool: reload command failed: $RELOAD_CMD" >&2
  fi
  sleep "$INTERVAL"
done
