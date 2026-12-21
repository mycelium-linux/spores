#!/bin/sh
# hydranos-service — one-click lifecycle adapter for the Hydranos service Spore.
#
#   hydranos-service.sh plan      [options]   print the exact install, change nothing
#   hydranos-service.sh install   [options]   pull the pinned image and start it
#   hydranos-service.sh start|stop|restart|status|health|logs|setup-code
#   hydranos-service.sh uninstall [--purge-data --yes-purge]
#
# Hydranos itself is upstream AGPL-3.0 software
# (https://github.com/Kheopsian/Hydranos). This adapter never redistributes it
# and never follows a floating tag: it pulls one digest-pinned image and
# refuses to start a container whose image is not that digest. The UI/API is
# published on loopback only by default; the mesh frontdoor (hydranos.myc) or
# an operator's reverse proxy is the way in. The two BitTorrent ports are
# published on all interfaces because peers dial them.
#
# This is a host-side operator tool, not guest code. The Spore package itself
# has no module, no network grant and no host-process permission.
set -eu

IMAGE="ghcr.io/kheopsian/hydranos@sha256:3f760b62f986bc593930ac0f375891eef6d44cba25dbeb62ae4fe526675d90cc"
DIGEST="sha256:3f760b62f986bc593930ac0f375891eef6d44cba25dbeb62ae4fe526675d90cc"
CONTAINER=${HYDRANOS_CONTAINER:-fungos-hydranos}
BASE=${HYDRANOS_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/fungos/hydranos}
UI_BIND=${HYDRANOS_UI_BIND:-127.0.0.1}
UI_PORT=${HYDRANOS_UI_PORT:-8199}
BT_BIND=${HYDRANOS_BT_BIND:-}
RUNTIME=${HYDRANOS_RUNTIME:-}
REPLACE=0
PURGE=0
YES_PURGE=0

usage() {
  cat <<'USAGE'
usage: hydranos-service.sh plan|install [options]
       hydranos-service.sh start|stop|restart|status|health|logs|setup-code
       hydranos-service.sh uninstall [--purge-data --yes-purge]

options:
  --home DIR       base directory; config/ and data/ live under it
                   (default ~/.local/share/fungos/hydranos)
  --bind-ui ADDR   UI/API bind address (default 127.0.0.1; loopback only)
  --ui-port N      UI/API host port (default 8199)
  --bt-bind ADDR   BitTorrent bind address (default all interfaces;
                   ports 16171 race and 16172 hoard, TCP+UDP)
  --runtime NAME   container runtime: docker or podman (default: auto-detect)
  --replace        install: replace an existing container on a different
                   image (config/ and data/ are kept)
USAGE
}

say() { printf 'hydranos-service: %s\n' "$*"; }
die() { printf 'hydranos-service: %s\n' "$*" >&2; exit 1; }

COMMAND=${1:-}
[ -n "$COMMAND" ] || { usage >&2; exit 2; }
shift || true

while [ $# -gt 0 ]; do
  case "$1" in
    --home) [ $# -ge 2 ] || die "--home needs DIR"; BASE=$2; shift 2 ;;
    --bind-ui) [ $# -ge 2 ] || die "--bind-ui needs ADDR"; UI_BIND=$2; shift 2 ;;
    --ui-port) [ $# -ge 2 ] || die "--ui-port needs N"; UI_PORT=$2; shift 2 ;;
    --bt-bind) [ $# -ge 2 ] || die "--bt-bind needs ADDR"; BT_BIND=$2; shift 2 ;;
    --runtime) [ $# -ge 2 ] || die "--runtime needs NAME"; RUNTIME=$2; shift 2 ;;
    --replace) REPLACE=1; shift ;;
    --purge-data) PURGE=1; shift ;;
    --yes-purge) YES_PURGE=1; shift ;;
    --help|-h) usage; exit 0 ;;
    *) die "unknown option $1" ;;
  esac
done

case "$UI_PORT" in
  ''|*[!0-9]*) die "--ui-port must be a number: $UI_PORT" ;;
esac

CONFIG_DIR="$BASE/config"
DATA_DIR="$BASE/data"
STATE_DIR=${XDG_STATE_HOME:-$HOME/.local/state}/loam/hydranos

detect_runtime() {
  if [ -n "$RUNTIME" ]; then
    command -v "$RUNTIME" >/dev/null 2>&1 || die "runtime not found: $RUNTIME"
    printf '%s' "$RUNTIME"
    return
  fi
  if command -v docker >/dev/null 2>&1; then printf 'docker'; return; fi
  if command -v podman >/dev/null 2>&1; then printf 'podman'; return; fi
  die "no container runtime found: install docker or podman, or pass --runtime (the Kata/Shroud backends fail closed the same way; there is no host-process fallback)"
}

bt_publish() {
  # Echo the -p arguments for the two BitTorrent ports.
  prefix=
  [ -n "$BT_BIND" ] && prefix="$BT_BIND:"
  printf '%s' "-p ${prefix}16171:16171/tcp -p ${prefix}16171:16171/udp -p ${prefix}16172:16172/tcp -p ${prefix}16172:16172/udp"
}

run_command() {
  rt=$1
  printf '%s run -d --name %s --restart unless-stopped --stop-timeout 150 --ulimit nofile=1048576:1048576 -p %s:%s:8199 %s -v %s:/config -v %s:/data %s' \
    "$rt" "$CONTAINER" "$UI_BIND" "$UI_PORT" "$(bt_publish)" "$CONFIG_DIR" "$DATA_DIR" "$IMAGE"
}

container_exists() {
  "$1" inspect "$CONTAINER" >/dev/null 2>&1
}

container_image() {
  # The image reference the existing container was created from, or empty.
  "$1" inspect --format '{{.Config.Image}}' "$CONTAINER" 2>/dev/null || true
}

case "$COMMAND" in
  plan)
    rt=${RUNTIME:-docker}
    printf 'image=%s\n' "$IMAGE"
    printf 'container=%s\n' "$CONTAINER"
    printf 'config_dir=%s\n' "$CONFIG_DIR"
    printf 'data_dir=%s\n' "$DATA_DIR"
    printf 'ui=http://%s:%s/\n' "$UI_BIND" "$UI_PORT"
    printf 'bt_ports=16171/tcp,16171/udp,16172/tcp,16172/udp\n'
    printf 'command=%s\n' "$(run_command "$rt")"
    say "plan only: nothing pulled, created or started"
    ;;
  install)
    rt=$(detect_runtime)
    mkdir -p "$CONFIG_DIR" "$DATA_DIR" "$STATE_DIR"
    if container_exists "$rt"; then
      existing=$(container_image "$rt")
      if [ "$existing" = "$IMAGE" ]; then
        "$rt" start "$CONTAINER" >/dev/null
        say "already installed on the pinned digest; started $CONTAINER"
        say "UI http://$UI_BIND:$UI_PORT/  health: hydranos-service.sh health"
        exit 0
      fi
      if [ "$REPLACE" != 1 ]; then
        die "container $CONTAINER exists on a different image ($existing); refusing to guess. Re-run with --replace to swap the container (config/ and data/ are kept), after backing up $CONFIG_DIR"
      fi
      say "replacing container on $existing (config/ and data/ kept)"
      "$rt" rm -f "$CONTAINER" >/dev/null
    fi
    say "pulling $IMAGE"
    "$rt" pull "$IMAGE" >/dev/null
    # Verify the pulled image really is the pinned digest before running it.
    digests=$("$rt" image inspect --format '{{range .RepoDigests}}{{.}} {{end}}' "$IMAGE" 2>/dev/null || true)
    case "$digests" in
      *"$DIGEST"*) ;;
      *) die "pulled image does not carry the pinned digest $DIGEST (RepoDigests: ${digests:-none}); refusing to start" ;;
    esac
    # shellcheck disable=SC2046
    "$rt" run -d --name "$CONTAINER" --restart unless-stopped --stop-timeout 150 \
      --ulimit nofile=1048576:1048576 \
      -p "$UI_BIND:$UI_PORT:8199" \
      $(bt_publish) \
      -v "$CONFIG_DIR:/config" -v "$DATA_DIR:/data" \
      "$IMAGE" >/dev/null
    {
      printf 'image=%s\n' "$IMAGE"
      printf 'container=%s\n' "$CONTAINER"
      printf 'config_dir=%s\n' "$CONFIG_DIR"
      printf 'data_dir=%s\n' "$DATA_DIR"
      printf 'ui_bind=%s\nui_port=%s\n' "$UI_BIND" "$UI_PORT"
      printf 'installed_at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    } > "$STATE_DIR/service.meta"
    say "installed and started $CONTAINER"
    say "UI http://$UI_BIND:$UI_PORT/ (loopback by default; hydranos.myc via the mesh frontdoor)"
    say "first run: hydranos-service.sh setup-code, then create the admin account from this machine or a private network"
    ;;
  start|stop|restart)
    rt=$(detect_runtime)
    container_exists "$rt" || die "container $CONTAINER does not exist; run install first"
    if [ "$COMMAND" = stop ]; then
      # Hydranos flushes resume data on a clean stop; give it its 150s.
      "$rt" stop --time 150 "$CONTAINER" >/dev/null
    elif [ "$COMMAND" = restart ]; then
      "$rt" restart --time 150 "$CONTAINER" >/dev/null
    else
      "$rt" start "$CONTAINER" >/dev/null
    fi
    say "$COMMAND $CONTAINER done"
    ;;
  status)
    rt=$(detect_runtime)
    if container_exists "$rt"; then
      printf 'container=%s\n' "$CONTAINER"
      printf 'image=%s\n' "$(container_image "$rt")"
      printf 'state=%s\n' "$("$rt" inspect --format '{{.State.Status}}' "$CONTAINER" 2>/dev/null || echo unknown)"
      printf 'ui=http://%s:%s/\n' "$UI_BIND" "$UI_PORT"
    else
      printf 'container=%s\nstate=absent\n' "$CONTAINER"
      exit 1
    fi
    ;;
  health)
    rt=$(detect_runtime)
    container_exists "$rt" || die "container $CONTAINER does not exist; run install first"
    state=$("$rt" inspect --format '{{.State.Status}}' "$CONTAINER" 2>/dev/null || echo unknown)
    printf 'state=%s\n' "$state"
    [ "$state" = running ] || exit 1
    command -v curl >/dev/null 2>&1 || die "curl is required for the health probe"
    body=$(curl -fsS -m 5 "http://$UI_BIND:$UI_PORT/health" 2>/dev/null) || {
      printf 'health=unreachable\n'
      exit 1
    }
    printf 'health=%s\n' "$body"
    ;;
  logs)
    rt=$(detect_runtime)
    "$rt" logs --tail 60 "$CONTAINER"
    ;;
  setup-code)
    rt=$(detect_runtime)
    say "the setup code is a one-time secret: use it now, do not paste it into chat or a ticket" >&2
    "$rt" logs "$CONTAINER" 2>&1 | grep -i 'setup code' | tail -1 || die "no setup code in the log (admin account may already exist)"
    ;;
  uninstall)
    rt=$(detect_runtime)
    if container_exists "$rt"; then
      "$rt" stop --time 150 "$CONTAINER" >/dev/null 2>&1 || true
      "$rt" rm "$CONTAINER" >/dev/null
      say "removed container $CONTAINER"
    else
      say "container $CONTAINER already absent"
    fi
    if [ "$PURGE" = 1 ]; then
      [ "$YES_PURGE" = 1 ] || die "--purge-data deletes $CONFIG_DIR and $DATA_DIR (config, resume data, API key and every downloaded byte); re-run with --yes-purge if that is really intended"
      rm -rf "$CONFIG_DIR" "$DATA_DIR"
      say "purged $CONFIG_DIR and $DATA_DIR"
    else
      say "kept $CONFIG_DIR and $DATA_DIR (pass --purge-data --yes-purge to delete them)"
    fi
    ;;
  *)
    usage >&2
    exit 2
    ;;
esac
