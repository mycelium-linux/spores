#!/usr/bin/env bash
# vnc-node.sh — host adapter for dev.fungos.vnc.
#
# Installs per-user units that expose this node's desktop over VNC, reachable
# only through the Mycelium overlay (or loopback), never a public interface:
#
#   fungos-vnc-rfb.service    x11vnc/wayvnc, RFB on 127.0.0.1 only
#   fungos-vnc-web.service    websockify+noVNC on the overlay address only
#   fungos-vnc-health.service loopback /healthz adapter (RFB banner probe)
#   fungos-vnc-lease.service  mycelium-lease publish, kind=vnc, per-node name
#
# Auth model: the overlay is the identity boundary (only enrolled fleet
# peers can route to the overlay address); RFB additionally requires an
# ephemeral per-session password minted by `session` below (rotated on every
# mint, expires, never a shared static secret, never in a URL the spore
# publishes). Frontdoor/Palisade TLS termination in front of the web unit is
# the preferred browser path; the lease advertises auth/acl attributes so
# Canvas can refuse to place the surface for non-owner audiences.
set -euo pipefail

STATE="${XDG_CONFIG_HOME:-$HOME/.config}/fungos-vnc"
UNITS="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
AUDIT="${XDG_STATE_HOME:-$HOME/.local/state}/fungos-vnc/audit.log"
RFB_PORT="${VNC_RFB_PORT:-5901}"
WEB_PORT="${VNC_WEB_PORT:-6081}"
HEALTH_PORT="${VNC_HEALTH_PORT:-6082}"
NODE_NAME="${VNC_NODE_NAME:-$(hostname -s)}"
DISPLAY_ARG="${VNC_DISPLAY:-}"
NODE_ID="${VNC_NODE_ID:-}"

die() { echo "vnc-node: $*" >&2; exit 1; }
audit() { mkdir -p "$(dirname "$AUDIT")"; printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >>"$AUDIT"; }

overlay_addr() {
  ip -6 -brief addr show mycelium0 2>/dev/null | awk '{print $3}' | cut -d/ -f1 | grep '^fd7a:' | head -1
}

detect_display() {
  if [ -n "$DISPLAY_ARG" ]; then echo "$DISPLAY_ARG"; return; fi
  # Prefer an existing X display with a socket; fall back to :0.
  for s in /tmp/.X11-unix/X*; do
    [ -e "$s" ] && { echo ":${s##*/X}"; return; }
  done
  echo ":0"
}

mint_password() {
  # 8 chars is the RFB protocol maximum; ephemeral + overlay-gated.
  head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 8
}

cmd_install() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --display) DISPLAY_ARG="$2"; shift 2;;
      --node-id) NODE_ID="$2"; shift 2;;
      --node-name) NODE_NAME="$2"; shift 2;;
      *) die "unknown option $1";;
    esac
  done
  command -v x11vnc >/dev/null || command -v wayvnc >/dev/null || die "need x11vnc or wayvnc installed"
  command -v websockify >/dev/null || die "need websockify installed"
  [ -d /usr/share/novnc ] || die "need noVNC assets at /usr/share/novnc"
  local disp bind
  disp="$(detect_display)"
  bind="$(overlay_addr || true)"
  [ -n "$bind" ] || bind="127.0.0.1"
  mkdir -p "$STATE" "$UNITS"
  chmod 700 "$STATE"
  cat >"$STATE/config" <<EOF
node_name=$NODE_NAME
node_id=$NODE_ID
display=$disp
bind=$bind
rfb_port=$RFB_PORT
web_port=$WEB_PORT
health_port=$HEALTH_PORT
EOF
  # Initial ephemeral credential so RFB never runs unauthenticated.
  cmd_session >/dev/null
  cat >"$UNITS/fungos-vnc-rfb.service" <<EOF
[Unit]
Description=Mycelium VNC RFB server ($NODE_NAME $disp, loopback only)
After=network.target
[Service]
ExecStart=/usr/bin/x11vnc -display $disp -localhost -rfbport $RFB_PORT -rfbauth $STATE/passwd -forever -noxdamage -wait 20
Restart=on-failure
RestartSec=3
[Install]
WantedBy=default.target
EOF
  local listen="$bind:$WEB_PORT"; case "$bind" in *:*) listen="[$bind]:$WEB_PORT";; esac
  cat >"$UNITS/fungos-vnc-web.service" <<EOF
[Unit]
Description=Mycelium VNC noVNC gateway ($NODE_NAME, overlay only)
After=fungos-vnc-rfb.service
[Service]
ExecStart=/usr/bin/websockify --web=/usr/share/novnc $listen 127.0.0.1:$RFB_PORT
Restart=on-failure
RestartSec=3
[Install]
WantedBy=default.target
EOF
  cat >"$UNITS/fungos-vnc-health.service" <<EOF
[Unit]
Description=Mycelium VNC health adapter ($NODE_NAME)
[Service]
ExecStart=/usr/bin/python3 $STATE/health.py $HEALTH_PORT $RFB_PORT
Restart=on-failure
RestartSec=3
[Install]
WantedBy=default.target
EOF
  cat >"$STATE/health.py" <<'PY'
import socket, sys
from http.server import BaseHTTPRequestHandler, HTTPServer
port, rfb = int(sys.argv[1]), int(sys.argv[2])
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        ok = False
        try:
            with socket.create_connection(("127.0.0.1", rfb), timeout=2) as s:
                ok = s.recv(12).startswith(b"RFB ")
        except OSError:
            pass
        body = b"ok\n" if ok else b"rfb-down\n"
        self.send_response(200 if ok else 503)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def log_message(self, *a):
        pass
HTTPServer(("127.0.0.1", port), H).serve_forever()
PY
  if [ -n "$NODE_ID" ] && [ -x "$HOME/.local/bin/mycelium-lease" ]; then
    cat >"$UNITS/fungos-vnc-lease.service" <<EOF
[Unit]
Description=Publish Mycelium VNC lease ($NODE_NAME)
After=fungos-vnc-web.service
[Service]
ExecStart=$HOME/.local/bin/mycelium-lease publish --node-id $NODE_ID --kind vnc --endpoint http://[$bind]:$WEB_PORT --attribute capabilities=vnc.view+vnc.control --attribute auth=overlay+ephemeral-rfb --attribute acl=owner-only --attribute node_name=$NODE_NAME --attribute spore_id=dev.fungos.vnc --attribute healthz=http://127.0.0.1:$HEALTH_PORT/healthz --ttl 240 --every 80
Restart=always
RestartSec=5
[Install]
WantedBy=default.target
EOF
  fi
  systemctl --user daemon-reload
  systemctl --user enable --now fungos-vnc-rfb fungos-vnc-web fungos-vnc-health >/dev/null
  [ -f "$UNITS/fungos-vnc-lease.service" ] && systemctl --user enable --now fungos-vnc-lease >/dev/null || true
  audit "install node=$NODE_NAME display=$disp bind=$bind"
  echo "vnc installed: node=$NODE_NAME display=$disp web=http://[$bind]:$WEB_PORT/vnc.html (overlay only)"
}

cmd_session() {
  # Mint a fresh ephemeral RFB password; prints it once to the operator.
  # Rotating invalidates the previous credential for new connections.
  mkdir -p "$STATE"; chmod 700 "$STATE"
  local pw; pw="$(mint_password)"
  if command -v x11vnc >/dev/null; then
    x11vnc -storepasswd "$pw" "$STATE/passwd" >/dev/null 2>&1
  else
    printf '%s' "$pw" >"$STATE/passwd"
  fi
  chmod 600 "$STATE/passwd"
  printf '%s' "$pw" >"$STATE/session-password"; chmod 600 "$STATE/session-password"
  date -u +%s >"$STATE/session-minted-at"
  audit "session-mint node=$NODE_NAME"
  echo "$pw"
}

cmd_status() {
  [ -f "$STATE/config" ] && cat "$STATE/config"
  systemctl --user --no-pager --plain list-units 'fungos-vnc-*' 2>/dev/null || true
  curl -fsS "http://127.0.0.1:$HEALTH_PORT/healthz" 2>/dev/null && echo "healthz ok" || echo "healthz FAIL"
}

cmd_uninstall() {
  systemctl --user disable --now fungos-vnc-rfb fungos-vnc-web fungos-vnc-health fungos-vnc-lease 2>/dev/null || true
  rm -f "$UNITS"/fungos-vnc-*.service
  systemctl --user daemon-reload
  audit "uninstall node=$NODE_NAME"
  echo "vnc units removed (state kept at $STATE)"
}

case "${1:-}" in
  install) shift; cmd_install "$@";;
  session) cmd_session;;
  status) cmd_status;;
  uninstall) cmd_uninstall;;
  *) echo "usage: vnc-node.sh install [--display :N] [--node-id ID] [--node-name NAME] | session | status | uninstall" >&2; exit 2;;
esac
