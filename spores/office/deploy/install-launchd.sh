#!/usr/bin/env bash
# Install the private Neo Canary office host under launchd. Stop manual copies
# on 48903/48906 first; this script refuses to guess which process owns a port.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
canary="${CANARY_ROOT:-$HOME/.mycelium-lanes/canary}"
uid="$(id -u)"
la="$HOME/Library/LaunchAgents"
mkdir -p "$la"
for name in dev.fpl.office-loam dev.fpl.office-docs-serve; do
  sed "s|@CANARY@|$canary|g" "$here/launchd/$name.plist.template" > "$la/$name.plist"
  plutil -lint "$la/$name.plist" >/dev/null
  launchctl bootout "gui/$uid/$name" 2>/dev/null || true
  launchctl bootstrap "gui/$uid" "$la/$name.plist"
  launchctl enable "gui/$uid/$name"
done
echo "installed $la/dev.fpl.office-*.plist"
echo "verify: launchctl print gui/$uid/dev.fpl.office-loam; curl -skI https://docs.myc"
