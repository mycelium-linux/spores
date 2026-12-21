# Hydranos

Hydranos is a self-hosted BitTorrent client built to seed a large library
from one box: two engines (race for releases being raced, hoard for the
long-term library), a live web UI, a native REST API and a
qBittorrent-compatible API so existing automation keeps working. This Spore
registers Hydranos as a Loam service, carries its catalog/runbook/media,
claims the `hydranos` anycast name, and ships the host adapters that install
it in one click and expose it to other Spores through three acquire IPC
verbs.

Hydranos itself remains the canonical torrent runtime. The Spore does not
reimplement a BitTorrent engine, tracker client, queue or web UI, and it does
not redistribute the upstream binary: the adapter pulls one digest-pinned
image at install time.

## Routes and identity

- Mesh name: `hydranos.myc` / `hydranos` (ALPN `soil/http/1`, TTL 240s),
  published by Loam/Mycelium in front of the loopback service.
- UI and API: `http://127.0.0.1:8199/` on the host that runs it. Loopback is
  the default and the recommendation; `--bind-ui` exists for an operator who
  deliberately wants another bind, and a public bind should sit behind the
  Palisade/SSO edge, never bare.
- BitTorrent ports: 16171 (race) and 16172 (hoard), TCP and UDP, published on
  all interfaces because peers dial them (`--bt-bind` to narrow).
- Health: `GET /health` (public route, status word and version).
- Image: `ghcr.io/kheopsian/hydranos@sha256:3f760b62f986bc593930ac0f375891eef6d44cba25dbeb62ae4fe526675d90cc`
  (multi-arch index, linux/amd64 and linux/arm64). Upgrading is a deliberate
  digest bump in this Spore, not a floating tag: back up `config/` first,
  then `hydranos-service.sh install --replace`.

## Install and lifecycle

```sh
soil install --id dev.fungos.hydranos --json
sh tools/hydranos-service.sh plan      # exact command, changes nothing
sh tools/hydranos-service.sh install   # one click: pull pinned digest, start
sh tools/hydranos-service.sh health
```

From a checkout without the Store:

```sh
loam install spores/hydranos --root ~/.local/share/fungos/spores --allow-unsigned-dev
```

The adapter owns one container (`fungos-hydranos`, restart unless-stopped,
150s stop timeout so resume data flushes, `nofile` ulimit raised for library
scale) and two explicit directories under
`~/.local/share/fungos/hydranos/` (override with `--home` or `HYDRANOS_HOME`):

- `config/` mounted at `/config`: `default.toml` (API key, admin password
  hash), resume data and the SQLite store. This is the directory to back up
  before any upgrade.
- `data/` mounted at `/data`: payload. The acquire verbs save here by
  default (`--save-path /data` in container terms).

It fails closed: no docker/podman runtime, a pulled image without the pinned
digest, or an existing container on a different image (without `--replace`)
are all refusals, never a fallback to a host process or a floating tag. The
Kata and Shroud backend Spores declare the microVM contracts for hosts that
want stronger isolation than a container; this adapter is the container
path.

First run: the daemon prints a one-time setup code in its log while no admin
account exists. `sh tools/hydranos-service.sh setup-code` shows it (treat it
as a secret), then open the UI from the same machine or a private network,
enter the code and create the admin account. A fresh install has no category
and no default folder; the acquire verbs pass category `acquire` and save
path `/data` explicitly, and the first add dialog in the UI wants `/data` as
the destination folder.

Lifecycle verbs: `start`, `stop`, `restart`, `status`, `health`, `logs`,
`setup-code`, `uninstall`. Uninstall removes the container only and keeps
`config/` and `data/`; deleting them takes the explicit
`uninstall --purge-data --yes-purge`. Removing the Spore package likewise
never stops or deletes the service, its config or its payload.

## Acquire IPC

Other Spores, directors and scripts acquire content through three verbs.
Each prints exactly one JSON object on stdout; errors are one JSON object on
stderr with a non-zero exit. The adapter reads the API key from
`config/default.toml` (or `HYDRANOS_API_KEY`) and sends it as `X-Api-Key`;
the key is never printed. `HYDRANOS_URL` overrides the API base
(default `http://127.0.0.1:8199`). `--dry-run` on add/list prints the shaped
request, redacted, and touches nothing.

### acquire.add

```sh
sh tools/hydranos-acquire.sh acquire.add 'magnet:?xt=urn:btih:<info-hash>' \
  [--category acquire] [--mode hoard|race] [--save-path /data] \
  [--tag TAG]... [--stopped] [--requested-by WHO]
```

The source may be a magnet link, an http(s) `.torrent` URL, or a `.torrent`
file on this host (multipart upload). Defaults are the library path:
category `acquire`, hoard engine, save path `/data`. Adding a torrent that
is already present is `status: "present"`, not an error, so callers can
retry safely.

Every add writes an intent record to
`~/.local/state/loam/hydranos/acquire/<info-hash>.json`: source kind,
category, mode, requester, pinned image digest and timestamp. A magnet is
recorded redacted — info-hash and display name only, with a tracker count.
Tracker URLs can carry passkeys, so they are stripped from the record, from
dry-run output and from errors, always.

### acquire.list

```sh
sh tools/hydranos-acquire.sh acquire.list \
  [--mode hoard|race] [--category C] [--state S] [--search Q] \
  [--limit N] [--offset N]
```

Returns `total`, `filtered` and normalized rows: `info_hash`, `name`,
`state`, `progress`, `category`, `save_path`, `content_path`, `size`,
`added_time`, `agent`. This is the polling surface for "is it done yet":
`progress` 1 and a seeding state mean commit will accept it.

### acquire.commit

```sh
sh tools/hydranos-acquire.sh acquire.commit <info-hash> --vfs-root DIR \
  [--data-dir DIR] [--content-path PATH] [--name NAME] \
  [--link copy|hardlink] [--requested-by WHO]
```

Commit is how a completed download becomes VFS content with provenance:

1. The adapter asks Hydranos for the torrent's file list and refuses
   anything that is not complete. Partial payload never enters the VFS.
2. Payload is copied (or hardlinked with `--link hardlink`, falling back to
   copy across filesystems) into
   `<vfs-root>/hydranos/<info-hash>/payload/`. The seeding copy in `data/`
   is never moved or deleted, so seeding obligations survive commit.
3. Every file is SHA-256'd into
   `<vfs-root>/hydranos/<info-hash>/provenance.json`
   (schema `fungos.hydranos.acquire-commit/1`): info-hash, name, category,
   requester, commit time, whether the API completeness check ran, the
   pinned image digest, the redacted intent record from `acquire.add`, and
   per-file path/size/SHA-256.
4. The write is staged in a temporary sibling directory and renamed into
   place, so a crashed commit leaves nothing half-visible. Committing the
   same info-hash again returns `status: "already-committed"`; a destination
   that exists without provenance is a refusal, never a merge.

`--vfs-root` is required (or `HYDRANOS_VFS_ROOT`): commit never guesses
where the VFS lives. `--content-path` names the completed file or directory
on this host when it cannot be derived from the API's `content_path` and the
data directory. `--offline` skips the API completeness check for recovery
work and is recorded as `api_checked: false` in the provenance, so a reader
can tell the difference.

Path safety is enforced on the way in: payload paths from the API must be
relative with no `..`, absolute paths and symlinks are refused, and file
sizes must match what Hydranos reports.

## Verification

```sh
sh tools/hydranos-service.sh plan     # pinned digest, loopback UI, BT ports
sh tools/hydranos-service.sh health   # container running + /health answers
curl -fsS http://127.0.0.1:8199/health
sh spores/hydranos/tests/acquire_fixture.sh   # offline fixture, no daemon
```

The fixture proves plan shaping, magnet passkey redaction in dry-run add,
list request shaping, and an offline commit's provenance, hashing and
idempotence without a network or a container runtime.

## Safety and boundaries

- No ambient authority: the Spore package has no module, no network grant
  and no host process permission. Both adapters are host-side operator
  tools, not guest code, and the Lua status view sees no torrent, magnet or
  credential.
- Digest, not tag: the image is pinned by SHA-256 digest and verified after
  pull. A different digest is a different service and needs an explicit
  `--replace` after a config backup.
- Loopback UI: the web UI and API bind `127.0.0.1` by default. The setup
  code and admin account are created from a private network; the API key
  lives only in `config/default.toml` on the host.
- Passkeys stay secret: tracker parameters are stripped from every record
  and output the acquire adapter writes. The full magnet goes only to the
  local Hydranos API.
- Commit copies, never moves, and refuses partial payload, unsafe paths,
  symlinks and size mismatches. Uninstall keeps config and data unless an
  operator explicitly purges both.
- Upstream license: Hydranos is AGPL-3.0. This package is MIT and contains
  no upstream code; it pulls the upstream image by digest at install time.
  Offering a modified Hydranos to others over a network carries the AGPL
  source obligation upstream describes.

License: MIT (package); Hydranos upstream is AGPL-3.0.
