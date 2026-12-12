#!/usr/bin/env bash
# Refresh the canonical inputs from the trackers and the existing internal views.
#
#   spores/mycelium-yet/tools/capture.sh
#
# This is a host-side capture, not part of the Spore. It fails on a missing
# mapped task rather than substituting a guessed status.
set -Eeuo pipefail

ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
cd "$ROOT"
input="$ROOT/examples/input.json"
tmp=$(mktemp "${TMPDIR:-/tmp}/mycelium-yet.XXXXXX")
trap 'rm -f "$tmp" "$tmp.next"' EXIT
cp "$input" "$tmp"

while IFS='|' read -r task book; do
    [ -n "$task" ] || continue
    record=$(FUNGOS_RECORDS_BOOK="$book" mb show "$task" --json)
    status=$(printf '%s' "$record" | jq -r 'if type=="array" then .[0] else . end | .status // "unknown"')
    title=$(printf '%s' "$record" | jq -r 'if type=="array" then .[0] else . end | .title // ""')
    evidence=$(printf '%s' "$record" | jq -c 'if type=="array" then .[0] else . end | .evidence // []')
    jq --arg task "$task" --arg status "$status" --arg title "$title" --argjson evidence "$evidence" \
        '.claims = [.claims[] | if .task == $task then .status = $status | .title = $title | .evidence = $evidence else . end]' \
        "$tmp" > "$tmp.next"
    mv "$tmp.next" "$tmp"
done <<'TASKS'
shared-infra-223j|fpl/avery/marbles
shared-infra-4n9.3|fpl/avery/marbles
mycelium-ya35|personal/avery/marbles
mycelium-a796|personal/avery/marbles
SOIL-4aqx|personal/avery/marbles
SOIL-szha|personal/avery/marbles
SOIL-i55w|personal/avery/marbles
theseus-on-loam-p1-director|personal/avery/marbles
fpl-vfs-native-sync-evidence|fpl/avery/marbles
theseus-on-loam-0037|personal/avery/marbles
theseus-on-loam-0038|personal/avery/marbles
shared-infra-9tn|fpl/avery/marbles
TASKS

# Existing internal views: copy facts, never infer a green state from a missing
# command. A failed probe leaves the committed detail untouched but prints a
# warning so the operator knows the input was not refreshed.
if command -v loam >/dev/null 2>&1 && loam_json=$(loam status --json 2>/dev/null); then
    detail=$(printf '%s' "$loam_json" | jq -r '"\(.installs|length) installs / \(.roots|length) roots / \([.installs[]|select(.warm)]|length) warm"')
    jq --arg detail "$detail" '.systems = [.systems[] | if .name == "Loam" then .detail = $detail else . end]' "$tmp" > "$tmp.next"
    mv "$tmp.next" "$tmp"
else
    printf 'warning: loam status unavailable; Loam detail left as committed\n' >&2
fi

if command -v mycelium-vfs >/dev/null 2>&1 && vfs_json=$(mycelium-vfs roots --json 2>/dev/null); then
    count=$(printf '%s' "$vfs_json" | jq 'length')
    detail="$count roots; native sync evidence is tracked by fpl-vfs-native-sync-evidence"
    jq --arg detail "$detail" '.systems = [.systems[] | if .name == "VFS" then .detail = $detail else . end]' "$tmp" > "$tmp.next"
    mv "$tmp.next" "$tmp"
else
    printf 'warning: mycelium-vfs roots unavailable; VFS detail left as committed\n' >&2
fi

if command -v mycelium >/dev/null 2>&1 && fleet_json=$(mycelium fleet status --json 2>/dev/null); then
    now=$(date +%s)
    summary=$(printf '%s' "$fleet_json" | jq -r --argjson now "$now" '[(.[]|select((.last_seen // 0) >= ($now - 900)))] as $live | "\(length) peers / \($live|length) live at capture"')
    jq --arg detail "$summary" '.systems = [.systems[] | if .name == "Fleet" then .detail = $detail else . end]' "$tmp" > "$tmp.next"
    mv "$tmp.next" "$tmp"
else
    printf 'warning: mycelium fleet status unavailable; Fleet detail left as committed\n' >&2
fi

# Existing canonical storage-accounting projection. Keep Studio/shared
# attribution explicit as unknown; never infer zero from an unreachable node.
vfs_bin=${FUNGOS_VFS_BIN:-$HOME/.local/bin/fungos-vfs}
vfs_root=${FUNGOS_VFS_ROOT:-$HOME/.local/share/fungos/worktree-backups}
vfs_cas=${FUNGOS_VFS_CAS:-$HOME/.local/share/fungos-vfs}
storage_path=projections/storage-accounting/1211/latest.json
storage_tmp=$(mktemp "${TMPDIR:-/tmp}/mycelium-yet-storage.XXXXXX")
if [ -x "$vfs_bin" ] && "$vfs_bin" --root "$vfs_root" --cas "$vfs_cas" get "$storage_path" --output "$storage_tmp" >/dev/null 2>&1; then
    detail=$(jq -r '"4 nodes; canonical CAS \(.nodes[\"agora-one\"].local_vfs_cas_physical_bytes) B; unique CID \(.nodes[\"agora-one\"].unique_cid_bytes) B; 88 disposable metadata roots reclaimed; no bulk replica; no CAS deletion"' "$storage_tmp")
    sys=$(jq -nc --arg d "$detail" --arg s "vfs://$storage_path" '{name:"Storage",state:"warning",detail:$d,source:$s,task:"SOIL-szha"}')
    jq --argjson sys "$sys" --arg s "vfs://$storage_path" '.systems = ([.systems[] | select(.name != "Storage")] + [$sys]) | .sources = ([.sources[] | select(. != $s)] + [$s])' "$tmp" > "$tmp.next"
    mv "$tmp.next" "$tmp"
else
    printf 'warning: storage-accounting VFS projection unavailable; Storage detail left as committed\n' >&2
fi
rm -f "$storage_tmp"

captured=$(date -u '+%Y-%m-%d %H:%MZ')
jq --arg captured "$captured" '.captured = $captured' "$tmp" > "$input"
printf 'wrote %s at %s\n' "$input" "$captured"
