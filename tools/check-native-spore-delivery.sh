#!/usr/bin/env bash
# Acceptance harness for native Spore delivery. It deliberately has no
# localhost mode: a local-only response is not delivery, and a remote device is
# mandatory. It checks the native lease, derived frontdoor route, DNS service
# name, and an actual app response from another enrolled device.
set -euo pipefail
service="${1:-${SERVICE:-}}"
remote="${REMOTE:-}"
expect="${EXPECT_BODY:-}"
if [[ -z "$service" ]]; then
  echo "usage: SERVICE=docs.myc REMOTE=user@host tools/check-native-spore-delivery.sh [service]" >&2
  exit 2
fi
if [[ -z "$remote" ]]; then
  echo "blocked: REMOTE is required; localhost/same-host names are not delivery" >&2
  exit 2
fi
command -v mycelium >/dev/null || { echo "blocked: mycelium CLI missing" >&2; exit 2; }
command -v python3 >/dev/null || { echo "blocked: python3 missing" >&2; exit 2; }

check_services() {
  local where="$1"
  local json
  json="$(mycelium services --json)"
  python3 - "$service" "$json" <<'PY'
import json, sys
service, raw = sys.argv[1], sys.argv[2]
data = json.loads(raw)
hits = []
for obs in data.get("observations", []):
    value = obs.get("value", {})
    names = value.get("names") or []
    if service in names:
        hits.append({"service_id": obs.get("service_id"), "names": names,
                     "endpoints": value.get("endpoints"), "expires_at": obs.get("expires_at"),
                     "provenance": obs.get("provenance")})
if not hits:
    print(f"blocked: no native lease claims {service}", file=sys.stderr)
    sys.exit(1)
print(json.dumps(hits, indent=2))
PY
}

check_frontdoor() {
  local json derived
  json="$(mycelium frontdoor status --json)"
  derived="$(python3 -c 'import json,sys; d=json.load(sys.stdin); print((d.get("health") or {}).get("body",{}).get("derived_routes",0))' <<<"$json")"
  if [[ "${derived:-0}" -lt 1 ]]; then
    echo "blocked: frontdoor derived_routes=$derived; a manual route does not satisfy native publication" >&2
    exit 1
  fi
  echo "frontdoor derived_routes=$derived"
}

check_dns() {
  local json
  json="$(mycelium dns zone --zone all --json)"
  python3 - "$service" "$json" <<'PY'
import json, sys
service, raw = sys.argv[1], sys.argv[2]
records = json.loads(raw)
if not any(r.get("name") == service for r in records):
    print(f"blocked: DNS zone has no record for {service}", file=sys.stderr)
    sys.exit(1)
print(f"dns: {service} present")
PY
}

echo "== local lease =="
check_services local
echo "== local derived route =="
check_frontdoor
echo "== local DNS =="
check_dns
echo "== remote lease =="
ssh -o BatchMode=yes -o ConnectTimeout=15 "$remote" "mycelium services --json" > /tmp/native-delivery-remote-services.json
python3 - "$service" /tmp/native-delivery-remote-services.json <<'PY'
import json, sys
service, path = sys.argv[1], sys.argv[2]
data = json.load(open(path))
if not any(service in (o.get("value",{}).get("names") or []) for o in data.get("observations", [])):
    print(f"blocked: remote catalog has no lease for {service}", file=sys.stderr)
    sys.exit(1)
print(f"remote lease: {service} present")
PY
echo "== remote native-name app response =="
body="$(ssh -o BatchMode=yes -o ConnectTimeout=15 "$remote" "curl -fsSk -m 20 https://$service/")"
if [[ -n "$expect" && "$body" != *"$expect"* ]]; then
  echo "blocked: remote app response did not contain $expect" >&2
  exit 1
fi
printf 'remote app: %s bytes\n' "${#body}"
echo "PASS: native install -> lease/DNS -> cross-device app interaction"
