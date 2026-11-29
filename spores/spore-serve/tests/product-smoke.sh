#!/usr/bin/env bash
# Product-level macOS smoke for the spore-serve session picker.
#
# This drives the real page in the real Wry host and reads its accessibility
# tree. It covers loading, empty, denied, offline, degraded, and retry recovery.
# It is opt-in because it needs macOS, Wry, and a GUI session.
set -Eeuo pipefail

ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.." && pwd)
SERVE=${SPORE_SERVE_BIN:-$ROOT/target/debug/spore-serve}
WINDOW=${LOAM_WINDOW_BIN:-$HOME/.local/bin/loam-window}
state_port=${SPORE_SERVE_TEST_PORT:-58190}
serve_port=${SPORE_SERVE_WEB_PORT:-58191}
WORK=$(mktemp -d "${TMPDIR:-/tmp}/spore-serve-smoke.XXXXXX")
STATE="$WORK/state"
state_pid=
serve_pid=
window_pid=
cleanup() {
    for pid in "$window_pid" "$serve_pid" "$state_pid"; do
        [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
    done
    rm -rf "$WORK"
}
trap cleanup EXIT

[ "$(uname -s)" = Darwin ] || { echo "skip: macOS GUI required"; exit 0; }
[ -x "$SERVE" ] || { echo "skip: build with cargo build -p spore-serve"; exit 0; }
[ -x "$WINDOW" ] || { echo "skip: loam-window not installed"; exit 0; }

cat >"$WORK/state-server.py" <<'PY'
from http.server import BaseHTTPRequestHandler, HTTPServer
import json, pathlib, sys, time
state = pathlib.Path(sys.argv[1])
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def sendj(self, code, obj):
        b=json.dumps(obj).encode(); self.send_response(code)
        self.send_header('content-type','application/json')
        self.send_header('content-length',str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        mode=state.read_text().strip() if state.exists() else 'empty'
        if self.path.startswith('/sessions'):
            if mode=='slow': time.sleep(1.5); return self.sendj(200, {'sessions':[]})
            if mode=='denied': return self.sendj(403, {'error':'unauthorized Desktop'})
            if mode=='offline': self.close_connection=True; return
            if mode=='degraded':
                b=b'<html>bad gateway</html>'; self.send_response(200)
                self.send_header('content-type','text/html'); self.send_header('content-length',str(len(b)))
                self.end_headers(); self.wfile.write(b); return
            return self.sendj(200, {'sessions':[]})
        if self.path.startswith('/targets'):
            return self.sendj(200, {'targets':[{'name':'local','label':'Local shell','kind':'shell','detail':'mock'}]})
        self.send_response(404); self.end_headers()
HTTPServer(('127.0.0.1', int(sys.argv[2])), H).serve_forever()
PY
printf 'empty\n' >"$STATE"
python3 "$WORK/state-server.py" "$STATE" "$state_port" >/dev/null 2>&1 &
state_pid=$!
"$SERVE" --root "$ROOT/spores/terminal" --view ui/grid.lua \
    --snapshot "$ROOT/spores/terminal/ui/snapshot.example.lua" \
    --theme "$ROOT/spores/themes/graphite.lua" --sdk "$ROOT/sdk" \
    --renderer "$ROOT/tools/shot.lua" --proxy "http://127.0.0.1:$state_port" \
    --bind "127.0.0.1:$serve_port" --title "Spore session states" >"$WORK/serve.log" 2>&1 &
serve_pid=$!
for _ in $(seq 1 30); do
    curl -fsS "http://127.0.0.1:$serve_port/" >/dev/null 2>&1 && break
    sleep .2
done
"$WINDOW" --url "http://127.0.0.1:$serve_port/" --title "Spore session states" --size 900x700 >/dev/null 2>&1 &
window_pid=$!
window_contents() {
    /usr/bin/osascript -e "tell application \"System Events\" to tell first process whose unix id is $window_pid to tell window 1 to get entire contents" 2>/dev/null || true
}
page_ready() { window_contents | grep -q 'button sessions'; }
for _ in $(seq 1 60); do page_ready && break; sleep .2; done
page_ready || { echo "FAIL - Wry page did not appear"; exit 1; }

click_menu() {
    /usr/bin/osascript -e "tell application \"System Events\" to tell first process whose unix id is $window_pid to click button \"sessions\" of UI element 1 of scroll area 1 of group 1 of group 1 of window 1" >/dev/null
}
retry() {
    /usr/bin/osascript -e "tell application \"System Events\" to tell first process whose unix id is $window_pid to click button \"Retry\" of UI element 1 of scroll area 1 of group 1 of group 1 of window 1" >/dev/null
}
open_picker() {
    local text
    page_ready || { sleep 1; page_ready || return 1; }
    text=$(window_contents)
    case "$text" in *'static text SESSIONS of'*) click_menu; sleep .2;; esac
    click_menu
    sleep 1
}
expect() { # description needle
    local text
    text=$(window_contents)
    case "$text" in *"$2"*) echo "ok - $1";; *) echo "FAIL - $1 (wanted $2)"; echo "$text" | tr ',' '\n' | tail -30; exit 1;; esac
}
reject() {
    local text; text=$(window_contents)
    case "$text" in *"$2"*) echo "FAIL - $1 (forbidden $2)"; exit 1;; *) echo "ok - $1";; esac
}

open_picker
expect "empty is a real empty state" "none open"
printf 'denied\n' >"$STATE"; open_picker
expect "403 is auth denied, not empty" "SESSIONS UNAVAILABLE"
expect "403 detail is visible" "denied: sessions HTTP 403"
reject "403 is not reported as none open" "none open"
printf 'offline\n' >"$STATE"; open_picker
expect "network loss is offline" "offline: sessions"
expect "offline offers Retry" "Retry"
reject "offline is not reported as none open" "none open"
printf 'degraded\n' >"$STATE"; open_picker
expect "non-JSON is degraded" "degraded: sessions returned non-JSON"
expect "degraded offers Retry" "Retry"
printf 'empty\n' >"$STATE"; retry; sleep 1
expect "retry recovers to empty" "none open"
printf 'slow\n' >"$STATE"; click_menu; sleep .2; click_menu
sleep .2
expect "loading is visible before the response" "LOADING"
echo "PASS spore-serve session picker product smoke"
