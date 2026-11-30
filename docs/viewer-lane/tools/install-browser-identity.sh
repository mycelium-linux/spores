#!/usr/bin/env bash
# Install an existing Mycelium operator key as a browser-selectable client
# identity. It re-signs the existing key with the local frontdoor client CA and
# both clientAuth+serverAuth EKUs, because macOS's client-identity policy will
# not offer a clientAuth-only certificate in Safari. It installs no new trust
# setting and does not touch the frontdoor CA trust store.
#
#   docs/viewer-lane/tools/install-browser-identity.sh [--dry-run]
#
# Environment overrides:
#   MYCELIUM_HOME   default ~/.mycelium
#   CLIENT_DIR      directory holding client-key.pem + client.pem
#   KEYCHAIN        default ~/Library/Keychains/login.keychain-db
#   IDENTITY_NAME   default CN from the existing certificate
set -euo pipefail

HOME_DIR=${HOME:?}
MYCELIUM_HOME=${MYCELIUM_HOME:-$HOME_DIR/.mycelium}
KEYCHAIN=${KEYCHAIN:-$HOME_DIR/Library/Keychains/login.keychain-db}
DRY_RUN=0
[ "${1:-}" = "--dry-run" ] && DRY_RUN=1

fail() { printf 'install-browser-identity: %s\n' "$*" >&2; exit 1; }
say() { printf 'install-browser-identity: %s\n' "$*"; }

[ -f "$KEYCHAIN" ] || fail "login keychain not found: $KEYCHAIN"
command -v openssl >/dev/null || fail "openssl is required"
command -v security >/dev/null || fail "security is required"

if [ -z "${CLIENT_DIR:-}" ]; then
  for candidate in \
    "$MYCELIUM_HOME/office-identity-live" \
    "$MYCELIUM_HOME/office-identity-rsa" \
    "$MYCELIUM_HOME/office-identity"; do
    if [ -f "$candidate/client-key.pem" ] && [ -f "$candidate/client.pem" ]; then
      CLIENT_DIR=$candidate
      break
    fi
  done
fi
[ -n "${CLIENT_DIR:-}" ] || fail "no client-key.pem/client.pem found; pass CLIENT_DIR"
[ -f "$CLIENT_DIR/client-key.pem" ] || fail "missing $CLIENT_DIR/client-key.pem"
[ -f "$CLIENT_DIR/client.pem" ] || fail "missing $CLIENT_DIR/client.pem"

if [ -z "${IDENTITY_NAME:-}" ]; then
  subject=$(openssl x509 -in "$CLIENT_DIR/client.pem" -noout -subject -nameopt RFC2253)
  IDENTITY_NAME=${subject#subject=}
  IDENTITY_NAME=${IDENTITY_NAME#CN=}
  IDENTITY_NAME=${IDENTITY_NAME%%,*}
fi
[ -n "$IDENTITY_NAME" ] || fail "could not derive a certificate CN; set IDENTITY_NAME"
SAN=${SAN:-${IDENTITY_NAME}.mycelium}

CA=
CA_KEY=
for pair in \
  "$MYCELIUM_HOME/frontdoor/ca.pem:$MYCELIUM_HOME/frontdoor/ca-key.pem" \
  "$MYCELIUM_HOME/web-authority/ca.pem:$MYCELIUM_HOME/web-authority/ca-key.pem"; do
  cert=${pair%%:*}; key=${pair#*:}
  if [ -f "$cert" ] && [ -f "$key" ]; then CA=$cert; CA_KEY=$key; break; fi
done
[ -n "$CA" ] || fail "no local frontdoor client CA/key found under $MYCELIUM_HOME"
[ -f "$CA" ] && [ -f "$CA_KEY" ] || fail "missing CA or CA key: $CA / $CA_KEY"

if security find-identity -v -p ssl-client "$KEYCHAIN" 2>/dev/null | grep -Fq "\"$IDENTITY_NAME\""; then
  say "browser-selectable identity already installed: $IDENTITY_NAME"
  exit 0
fi

say "client:   $CLIENT_DIR"
say "identity: $IDENTITY_NAME ($SAN)"
say "CA:       $CA"
say "keychain: $KEYCHAIN"
if [ "$DRY_RUN" -eq 1 ]; then
  say "dry run: would re-sign the existing key and import the identity"
  exit 0
fi

tmp=$(mktemp -d "${TMPDIR:-/tmp}/mycelium-browser-identity.XXXXXX")
trap 'rm -rf "$tmp"' EXIT INT TERM
chmod 700 "$tmp"
cat >"$tmp/ext.cnf" <<CNF
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=clientAuth,serverAuth
subjectAltName=DNS:$SAN
subjectKeyIdentifier=hash
authorityKeyIdentifier=keyid,issuer
CNF

openssl req -new -key "$CLIENT_DIR/client-key.pem" -out "$tmp/client.csr" -subj "/CN=$IDENTITY_NAME"
serial_args=(-CAcreateserial)
[ -f "$CA.srl" ] && serial_args=(-CAserial "$CA.srl")
openssl x509 -req -in "$tmp/client.csr" -CA "$CA" -CAkey "$CA_KEY" "${serial_args[@]}" \
  -days 365 -extfile "$tmp/ext.cnf" -out "$tmp/client.pem"
openssl x509 -in "$tmp/client.pem" -noout -subject -issuer -ext extendedKeyUsage -ext subjectAltName

# Remove an older same-CN certificate that macOS refuses to offer, then import
# the corrected certificate. The private key stays in CLIENT_DIR; only a
# short-lived PKCS#12 copy is created in the private temp directory.
security delete-identity -c "$IDENTITY_NAME" "$KEYCHAIN" >/dev/null 2>&1 || true
pass=$(openssl rand -hex 24)
openssl pkcs12 -export -legacy -out "$tmp/client.p12" \
  -inkey "$CLIENT_DIR/client-key.pem" -in "$tmp/client.pem" -certfile "$CA" \
  -name "$IDENTITY_NAME" -passout pass:"$pass" 2>/dev/null
security import "$tmp/client.p12" -k "$KEYCHAIN" -P "$pass" \
  -T /Applications/Safari.app -T /usr/bin/security 2>&1 | sed 's/^/  /'
unset pass

if ! security find-identity -v -p ssl-client "$KEYCHAIN" 2>/dev/null | grep -Fq "\"$IDENTITY_NAME\""; then
  fail "identity imported but macOS still will not offer it. Unlock the login keychain in the GUI session and rerun; do not disable mTLS."
fi
say "installed. Safari/Chrome will offer $IDENTITY_NAME for viewer.myc and docs.myc."
