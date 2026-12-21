#!/bin/sh
# native-service — a small generic supervisor adapter for the native backend.
#
# The native backend runs a verified service binary as this unprivileged user.
# On Linux it owns one systemd --user unit; on macOS it owns one LaunchAgent.
# It declares no registry, no container runtime and no network namespace: the
# service binary owns its own config, storage paths and listener.
#
#   native-service.sh install NAME --binary PATH [--arg ARG]... [--env K=V]...
#                        [--working-directory DIR] [--health-url URL] [--ready-url URL]
#                        [--description TEXT]
#   native-service.sh start|stop|restart|status|health|reload|uninstall NAME
set -eu

usage() {
  cat <<'USAGE'
usage: native-service.sh install NAME --binary PATH [--arg ARG]... [--env K=V]...
                         [--working-directory DIR] [--health-url URL] [--ready-url URL]
                         [--description TEXT]
       native-service.sh start|stop|restart|status|health|reload|uninstall NAME
USAGE
}

say() { printf 'native-service: %s\n' "$*"; }
die() { printf 'native-service: %s\n' "$*" >&2; exit 1; }
quote_sh() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }
xml_escape() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/"/\&quot;/g'; }

COMMAND=${1:-}
[ -n "$COMMAND" ] || { usage >&2; exit 2; }
shift || true

if [ "$COMMAND" != install ]; then
  NAME=${1:-}
  [ -n "$NAME" ] || { usage >&2; exit 2; }
  STATE_ROOT=${XDG_STATE_HOME:-$HOME/.local/state}/loam/backend-native
  STATE="$STATE_ROOT/$NAME"
  META="$STATE/meta"
  [ -f "$META" ] || die "service $NAME is not installed by the native backend"
  # shellcheck disable=SC1090
  . "$META"
  OS=$(uname -s)
  case "$OS" in
    Linux) UNIT="$HOME/.config/systemd/user/fungos-$NAME.service" ;;
    Darwin) PLIST="$HOME/Library/LaunchAgents/dev.fungos.$NAME.plist" ;;
    *) die "native backend supports Linux and macOS" ;;
  esac
  case "$COMMAND" in
    start)
      if [ "$OS" = Linux ]; then systemctl --user start "fungos-$NAME.service"; else launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null || true; fi
      say "started $NAME"
      ;;
    stop)
      if [ "$OS" = Linux ]; then systemctl --user stop "fungos-$NAME.service" || true; else launchctl bootout "gui/$(id -u)/dev.fungos.$NAME" 2>/dev/null || true; fi
      say "stopped $NAME"
      ;;
    restart)
      if [ "$OS" = Linux ]; then systemctl --user restart "fungos-$NAME.service"; else launchctl bootout "gui/$(id -u)/dev.fungos.$NAME" 2>/dev/null || true; sleep 1; launchctl bootstrap "gui/$(id -u)" "$PLIST"; fi
      say "restarted $NAME"
      ;;
    reload)
      if [ "$OS" = Linux ]; then
        systemctl --user reload "fungos-$NAME.service" 2>/dev/null || systemctl --user kill -s "${RELOAD_SIGNAL:-HUP}" --kill-whom=main "fungos-$NAME.service"
      else
        pid=$(launchctl print "gui/$(id -u)/dev.fungos.$NAME" 2>/dev/null | awk '/pid = / { print $3; exit }')
        [ -n "$pid" ] || die "no running pid for $NAME"
        kill -s "${RELOAD_SIGNAL:-HUP}" "$pid"
      fi
      say "reloaded $NAME"
      ;;
    status)
      if [ "$OS" = Linux ]; then systemctl --user show "fungos-$NAME.service" -p ActiveState -p SubState -p MainPID --value | paste -sd ' ' -; else launchctl print "gui/$(id -u)/dev.fungos.$NAME" 2>/dev/null | grep -E 'state =|pid =' | head -4; fi
      ;;
    health)
      for key in HEALTH_URL READY_URL; do
        eval "url=\${$key:-}"
        [ -n "$url" ] || continue
        code=$(curl -sS -m 5 -o /dev/null -w '%{http_code}' "$url" 2>/dev/null || true)
        printf '%s=%s\n' "$key" "$code"
        [ "$code" = 200 ] || exit 1
      done
      ;;
    uninstall)
      if [ "$OS" = Linux ]; then systemctl --user disable --now "fungos-$NAME.service" 2>/dev/null || true; rm -f "$UNIT"; systemctl --user daemon-reload 2>/dev/null || true; else launchctl bootout "gui/$(id -u)/dev.fungos.$NAME" 2>/dev/null || true; rm -f "$PLIST"; fi
      rm -rf "$STATE"
      say "uninstalled $NAME (data paths declared by the service are untouched)"
      ;;
    logs)
      if [ "$OS" = Linux ]; then journalctl --user -u "fungos-$NAME.service" -n 60 --no-pager 2>/dev/null || true; else tail -n 60 "$LOG_FILE" 2>/dev/null || true; fi
      ;;
    *) usage >&2; exit 2 ;;
  esac
  exit 0
fi

NAME=${1:-}
[ -n "$NAME" ] || { usage >&2; exit 2; }
shift || true
BINARY=
WORKDIR=
HEALTH_URL=
READY_URL=
RELOAD_SIGNAL=HUP
DESCRIPTION="fungOS native service $NAME"
ARGS_FILE=$(mktemp "${TMPDIR:-/tmp}/native-args.XXXXXX")
ENV_FILE=$(mktemp "${TMPDIR:-/tmp}/native-env.XXXXXX")
cleanup() { rm -f "$ARGS_FILE" "$ENV_FILE"; }
trap cleanup EXIT HUP INT TERM
while [ $# -gt 0 ]; do
  case "$1" in
    --binary) [ $# -ge 2 ] || die "--binary needs PATH"; BINARY=$2; shift 2 ;;
    --arg) [ $# -ge 2 ] || die "--arg needs ARG"; printf '%s\n' "$2" >> "$ARGS_FILE"; shift 2 ;;
    --env) [ $# -ge 2 ] || die "--env needs K=V"; printf '%s\n' "$2" >> "$ENV_FILE"; shift 2 ;;
    --working-directory) [ $# -ge 2 ] || die "--working-directory needs DIR"; WORKDIR=$2; shift 2 ;;
    --health-url) [ $# -ge 2 ] || die "--health-url needs URL"; HEALTH_URL=$2; shift 2 ;;
    --ready-url) [ $# -ge 2 ] || die "--ready-url needs URL"; READY_URL=$2; shift 2 ;;
    --reload-signal) [ $# -ge 2 ] || die "--reload-signal needs SIGNAL"; RELOAD_SIGNAL=$2; shift 2 ;;
    --description) [ $# -ge 2 ] || die "--description needs TEXT"; DESCRIPTION=$2; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) die "unknown option $1" ;;
  esac
done
[ -n "$BINARY" ] || die "--binary is required"
[ -x "$BINARY" ] || die "binary is not executable: $BINARY"
STATE_ROOT=${XDG_STATE_HOME:-$HOME/.local/state}/loam/backend-native
STATE="$STATE_ROOT/$NAME"
mkdir -p "$STATE/logs"
LOG_FILE="$STATE/logs/$NAME.log"

OS=$(uname -s)
case "$OS" in
  Linux)
    UNIT_DIR="$HOME/.config/systemd/user"
    UNIT="$UNIT_DIR/fungos-$NAME.service"
    mkdir -p "$UNIT_DIR"
    {
      printf '[Unit]\nDescription=%s\nAfter=network-online.target\nWants=network-online.target\n\n' "$DESCRIPTION"
      printf '[Service]\nType=simple\n'
      [ -n "$WORKDIR" ] && printf 'WorkingDirectory=%s\n' "$WORKDIR"
      while IFS= read -r env; do [ -n "$env" ] && printf 'Environment="%s"\n' "$(printf '%s' "$env" | sed 's/"/\\"/g')"; done < "$ENV_FILE"
      printf 'ExecStart="%s"' "$(printf '%s' "$BINARY" | sed 's/"/\\"/g')"
      while IFS= read -r arg; do
        [ -n "$arg" ] || continue
        printf ' "%s"' "$(printf '%s' "$arg" | sed 's/\\/\\\\/g; s/"/\\"/g')"
      done < "$ARGS_FILE"
      printf '\nExecReload=/bin/kill -%s $MAINPID\n' "$RELOAD_SIGNAL"
      printf 'Restart=on-failure\nRestartSec=2\nStandardOutput=append:%s\nStandardError=inherit\n\n' "$LOG_FILE"
      printf '[Install]\nWantedBy=default.target\n'
    } > "$UNIT"
    systemctl --user daemon-reload
    systemctl --user enable --now "fungos-$NAME.service"
    ;;
  Darwin)
    PLIST_DIR="$HOME/Library/LaunchAgents"
    PLIST="$PLIST_DIR/dev.fungos.$NAME.plist"
    mkdir -p "$PLIST_DIR"
    {
      printf '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n'
      printf '  <key>Label</key><string>dev.fungos.%s</string>\n' "$NAME"
      printf '  <key>ProgramArguments</key><array>\n    <string>%s</string>\n' "$(xml_escape "$BINARY")"
      while IFS= read -r arg; do [ -n "$arg" ] || continue; printf '    <string>%s</string>\n' "$(xml_escape "$arg")"; done < "$ARGS_FILE"
      printf '  </array>\n  <key>RunAtLoad</key><true/>\n  <key>KeepAlive</key><true/>\n'
      [ -n "$WORKDIR" ] && printf '  <key>WorkingDirectory</key><string>%s</string>\n' "$(xml_escape "$WORKDIR")"
      if [ -s "$ENV_FILE" ]; then
        printf '  <key>EnvironmentVariables</key><dict>\n'
        while IFS= read -r env; do [ -n "$env" ] || continue; k=${env%%=*}; v=${env#*=}; printf '    <key>%s</key><string>%s</string>\n' "$(xml_escape "$k")" "$(xml_escape "$v")"; done < "$ENV_FILE"
        printf '  </dict>\n'
      fi
      printf '  <key>StandardOutPath</key><string>%s</string>\n  <key>StandardErrorPath</key><string>%s</string>\n</dict>\n</plist>\n' "$(xml_escape "$LOG_FILE")" "$(xml_escape "$LOG_FILE")"
    } > "$PLIST"
    launchctl bootout "gui/$(id -u)/dev.fungos.$NAME" 2>/dev/null || true
    launchctl bootstrap "gui/$(id -u)" "$PLIST"
    ;;
  *) die "native backend supports Linux and macOS" ;;
esac

{
  printf 'NAME=%s\n' "$(quote_sh "$NAME")"
  printf 'BINARY=%s\n' "$(quote_sh "$BINARY")"
  printf 'LOG_FILE=%s\n' "$(quote_sh "$LOG_FILE")"
  printf 'HEALTH_URL=%s\n' "$(quote_sh "$HEALTH_URL")"
  printf 'READY_URL=%s\n' "$(quote_sh "$READY_URL")"
  printf 'RELOAD_SIGNAL=%s\n' "$(quote_sh "$RELOAD_SIGNAL")"
} > "$STATE/meta"
say "installed and started $NAME ($OS, binary $BINARY)"
