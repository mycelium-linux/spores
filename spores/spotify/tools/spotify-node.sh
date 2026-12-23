#!/bin/sh
# dev.fungos.spotify 0.2.0 — local-first Mycelium Spotify node adapter.
# Reads raspotify/librespot's local now-playing file (then MPD) on this node
# and serves normalized JSON overlay-only. No Spotify app registration, no
# OAuth, no secret. Missing source -> quiet typed empty state, never a prompt.
#
# Usage: spotify-node.sh install [--lease-only] | status | now-playing | uninstall
# Env overrides (install + serve):
#   SPOTIFY_BIND_ADDR   overlay IPv6 to bind (default: auto-detect fd7a:115c:a1f0:0:*)
#   SPOTIFY_PORT        default 8792
#   SPOTIFY_NOW_PLAYING_FILE  default /run/raspotify/now-playing.json
#   SPOTIFY_MPD_HOST / SPOTIFY_MPD_PORT  default 127.0.0.1 / 6600
#   SPOTIFY_DEVICE      device label (default: hostname)
#   SPOTIFY_NODE_ID     Mycelium node id for the lease (required to publish)
#   SPOTIFY_NODE_NAME   lease node_name attribute (default: hostname)
#   SPOTIFY_ENDPOINT    lease endpoint URI (default: http://[BIND]:PORT)
#   SPOTIFY_LEASE_BIN   mycelium-lease path (default: ~/.local/bin, then /usr/local/bin)
set -eu

PORT="${SPOTIFY_PORT:-8792}"
NP_FILE="${SPOTIFY_NOW_PLAYING_FILE:-/run/raspotify/now-playing.json}"
MPD_HOST="${SPOTIFY_MPD_HOST:-127.0.0.1}"
MPD_PORT="${SPOTIFY_MPD_PORT:-6600}"
DEVICE="${SPOTIFY_DEVICE:-$(hostname)}"
INSTALL_DIR="${SPOTIFY_INSTALL_DIR:-$HOME/.local/share/fungos-spotify}"
INSTALLED="$INSTALL_DIR/spotify-node.sh"
UNIT_DIR="$HOME/.config/systemd/user"

detect_overlay() {
  if [ -n "${SPOTIFY_BIND_ADDR:-}" ]; then printf '%s' "$SPOTIFY_BIND_ADDR"; return; fi
  ip -6 addr show scope global 2>/dev/null \
    | awk '/inet6 fd7a:115c:a1f0:0:/ {sub(/\/.*/, "", $2); print $2; exit}'
}

lease_bin() {
  if [ -n "${SPOTIFY_LEASE_BIN:-}" ]; then printf '%s' "$SPOTIFY_LEASE_BIN"; return; fi
  for p in "$HOME/.local/bin/mycelium-lease" /usr/local/bin/mycelium-lease; do
    [ -x "$p" ] && { printf '%s' "$p"; return; }
  done
}

# ---- embedded server (python3 stdlib only) --------------------------------
serve() {
  BIND="$(detect_overlay)"
  if [ -z "$BIND" ]; then
    echo "spotify-node: no Mycelium overlay address (fd7a:115c:a1f0:0:*) found; refusing to bind LAN/loopback" >&2
    exit 1
  fi
  SPOTIFY_BIND_ADDR="$BIND" SPOTIFY_PORT="$PORT" SPOTIFY_NOW_PLAYING_FILE="$NP_FILE" \
  SPOTIFY_MPD_HOST="$MPD_HOST" SPOTIFY_MPD_PORT="$MPD_PORT" SPOTIFY_DEVICE="$DEVICE" \
  exec python3 - <<'PYEOF'
import json, os, socket, sys
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

BIND = os.environ["SPOTIFY_BIND_ADDR"]
PORT = int(os.environ.get("SPOTIFY_PORT", "8792"))
NP_FILE = os.environ.get("SPOTIFY_NOW_PLAYING_FILE", "/run/raspotify/now-playing.json")
MPD_HOST = os.environ.get("SPOTIFY_MPD_HOST", "127.0.0.1")
MPD_PORT = int(os.environ.get("SPOTIFY_MPD_PORT", "6600"))
DEVICE = os.environ.get("SPOTIFY_DEVICE", "")

def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

def empty():
    return {"source": "mycelium-spotify", "title": None, "artist": None,
            "album": None, "uri": None, "track_uri": None, "playing": False,
            "state": "unavailable", "elapsed_seconds": None,
            "duration_seconds": None, "cover_url": None, "device": DEVICE,
            "updated_at": now_iso(), "quiet": True}

def first_line(v):
    if not v:
        return None
    return str(v).splitlines()[0].strip() or None

def from_raspotify():
    try:
        with open(NP_FILE, "r", encoding="utf-8") as f:
            d = json.load(f)
    except Exception:
        return None
    if not isinstance(d, dict) or not (d.get("title") or d.get("uri")):
        return None
    playing = bool(d.get("playing"))
    uri = d.get("uri") or None
    return {"source": "mycelium-spotify", "title": d.get("title"),
            "artist": d.get("artist"), "album": d.get("album"), "uri": uri,
            "track_uri": uri, "playing": playing,
            "state": "playing" if playing else "paused",
            "elapsed_seconds": d.get("elapsed_seconds"),
            "duration_seconds": d.get("duration_seconds"),
            "cover_url": first_line(d.get("cover_url")), "device": DEVICE,
            "updated_at": now_iso()}

def mpd_cmd(cmds):
    """Run MPD commands; return dict of key: value lines or None."""
    try:
        with socket.create_connection((MPD_HOST, MPD_PORT), timeout=2) as s:
            f = s.makefile("rwb")
            greeting = f.readline().decode("utf-8", "replace")
            if not greeting.startswith("OK MPD"):
                return None
            out = {}
            for cmd in cmds:
                f.write((cmd + "\n").encode()); f.flush()
                while True:
                    line = f.readline().decode("utf-8", "replace").rstrip("\n")
                    if line == "OK":
                        break
                    if line.startswith("ACK"):
                        return None
                    if ": " in line:
                        k, v = line.split(": ", 1)
                        out[k] = v
            return out
    except Exception:
        return None

def from_mpd():
    st = mpd_cmd(["status", "currentsong"])
    if not st or not st.get("Title"):
        return None
    state = st.get("state", "stop")
    elapsed = duration = None
    if st.get("elapsed"):
        try: elapsed = float(st["elapsed"])
        except ValueError: pass
    if st.get("duration"):
        try: duration = float(st["duration"])
        except ValueError: pass
    uri = st.get("file") or None
    return {"source": "mycelium-spotify", "title": st.get("Title"),
            "artist": st.get("Artist"), "album": st.get("Album"), "uri": uri,
            "track_uri": uri, "playing": state == "play",
            "state": {"play": "playing", "pause": "paused"}.get(state, "stopped"),
            "elapsed_seconds": elapsed, "duration_seconds": duration,
            "cover_url": None, "device": DEVICE, "updated_at": now_iso()}

def now_playing():
    return from_raspotify() or from_mpd() or empty()

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass
    def send_json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def do_GET(self):
        if self.path in ("/now-playing.json", "/now-playing", "/"):
            self.send_json(200, now_playing())
        elif self.path == "/healthz":
            np = now_playing()
            self.send_json(200, {"ok": True, "source": "mycelium-spotify",
                                 "state": np["state"], "device": DEVICE,
                                 "updated_at": now_iso()})
        else:
            self.send_json(404, {"error": "not_found", "quiet": True})
    def do_POST(self):
        if self.path != "/control":
            self.send_json(404, {"error": "not_found", "quiet": True}); return
        try:
            n = int(self.headers.get("Content-Length") or 0)
            req = json.loads(self.rfile.read(n) or b"{}")
        except Exception:
            req = {}
        action = req.get("action")
        cmd = {"resume": "pause 0", "play": "play", "pause": "pause 1"}.get(action)
        if cmd is None:
            self.send_json(400, {"error": "unknown_action", "quiet": True,
                                 "actions": ["resume", "pause", "play"]}); return
        # Control only ever goes to the local MPD; raspotify/librespot has no
        # local control channel, so absent MPD this is a typed quiet 501.
        if mpd_cmd([cmd]) is None:
            self.send_json(501, {"error": "control_unavailable", "quiet": True,
                                 "action": action}); return
        self.send_json(200, {"ok": True, "action": action, "via": "mpd",
                             "now_playing": now_playing()})

class Server(ThreadingHTTPServer):
    address_family = socket.AF_INET6
    daemon_threads = True

if __name__ == "__main__":
    srv = Server((BIND, PORT), Handler)
    print(f"fungos-spotify listening on [{BIND}]:{PORT} (overlay only)", flush=True)
    srv.serve_forever()
PYEOF
}

# ---- install / status / uninstall ------------------------------------------
install_adapter() {
  lease_only=0
  [ "${1:-}" = "--lease-only" ] && lease_only=1
  mkdir -p "$INSTALL_DIR" "$UNIT_DIR"
  # Copy self (resolve when invoked via a relative path).
  self="$0"
  case "$self" in /*) ;; *) self="$(pwd)/$self" ;; esac
  if [ "$self" != "$INSTALLED" ]; then cp "$self" "$INSTALLED"; fi
  chmod +x "$INSTALLED"

  bind="$(detect_overlay)"
  endpoint="${SPOTIFY_ENDPOINT:-}"
  if [ -z "$endpoint" ] && [ -n "$bind" ]; then endpoint="http://[$bind]:$PORT"; fi

  if [ "$lease_only" -eq 0 ]; then
    if [ -z "$bind" ]; then
      echo "spotify-node: no overlay address found; web unit not installed (refusing LAN bind)" >&2
      exit 1
    fi
    cat > "$UNIT_DIR/fungos-spotify-web.service" <<EOF
[Unit]
Description=Mycelium Spotify now-playing (local raspotify/MPD, overlay only)
After=network-online.target
[Service]
Environment=SPOTIFY_BIND_ADDR=$bind
Environment=SPOTIFY_PORT=$PORT
Environment=SPOTIFY_NOW_PLAYING_FILE=$NP_FILE
Environment=SPOTIFY_MPD_HOST=$MPD_HOST
Environment=SPOTIFY_MPD_PORT=$MPD_PORT
Environment=SPOTIFY_DEVICE=$DEVICE
ExecStart=$INSTALLED serve
Restart=on-failure
RestartSec=3
[Install]
WantedBy=default.target
EOF
  fi

  lb="$(lease_bin || true)"
  if [ -n "$lb" ] && [ -n "${SPOTIFY_NODE_ID:-}" ] && [ -n "$endpoint" ]; then
    cat > "$UNIT_DIR/fungos-spotify-lease.service" <<EOF
[Unit]
Description=Publish Mycelium Spotify lease (kind=spotify)
After=network-online.target
[Service]
ExecStart=$lb publish --node-id $SPOTIFY_NODE_ID --kind spotify --endpoint $endpoint --attribute capabilities=spotify.now-playing+spotify.playback.read --attribute acl=owner-only --attribute node_name=${SPOTIFY_NODE_NAME:-$DEVICE} --attribute spore_id=dev.fungos.spotify --attribute healthz=$endpoint/healthz --ttl 240 --every 80
Restart=always
RestartSec=5
[Install]
WantedBy=default.target
EOF
    echo "lease unit: $lb kind=spotify endpoint=$endpoint ttl=240 every=80"
  else
    echo "lease unit: skipped (mycelium-lease='${lb:-missing}' SPOTIFY_NODE_ID='${SPOTIFY_NODE_ID:+set}' endpoint='${endpoint:-missing}')"
    rm -f "$UNIT_DIR/fungos-spotify-lease.service"
  fi

  systemctl --user daemon-reload
  if [ "$lease_only" -eq 0 ]; then
    systemctl --user enable --now fungos-spotify-web.service
  fi
  if [ -f "$UNIT_DIR/fungos-spotify-lease.service" ]; then
    systemctl --user enable --now fungos-spotify-lease.service
  fi
  echo "installed: bind=${bind:-none} port=$PORT device=$DEVICE lease_only=$lease_only"
}

status_adapter() {
  systemctl --user --no-pager status fungos-spotify-web.service fungos-spotify-lease.service 2>&1 | head -n 30 || true
  bind="$(detect_overlay)"
  if [ -n "$bind" ]; then
    curl -sS --max-time 5 "http://[$bind]:$PORT/healthz" || true; echo
    curl -sS --max-time 5 "http://[$bind]:$PORT/now-playing.json" || true; echo
  fi
}

now_playing_cli() {
  bind="$(detect_overlay)"
  if [ -n "$bind" ] && curl -sS --max-time 5 "http://[$bind]:$PORT/now-playing.json" 2>/dev/null; then
    echo; return
  fi
  # Quiet typed empty state; never prompt for registration/OAuth.
  printf '{"source":"mycelium-spotify","state":"unavailable","quiet":true,"playing":false,"title":null,"artist":null,"album":null,"uri":null,"track_uri":null,"elapsed_seconds":null,"duration_seconds":null,"cover_url":null,"device":"%s"}\n' "$DEVICE"
}

uninstall_adapter() {
  systemctl --user disable --now fungos-spotify-web.service fungos-spotify-lease.service 2>/dev/null || true
  rm -f "$UNIT_DIR/fungos-spotify-web.service" "$UNIT_DIR/fungos-spotify-lease.service"
  systemctl --user daemon-reload || true
  echo "uninstalled units (adapter copy kept at $INSTALLED)"
}

case "${1:-}" in
  install) shift; install_adapter "$@" ;;
  serve) serve ;;
  status) status_adapter ;;
  now-playing) now_playing_cli ;;
  uninstall) uninstall_adapter ;;
  *) echo "usage: $0 install [--lease-only]|status|now-playing|uninstall" >&2; exit 2 ;;
esac
