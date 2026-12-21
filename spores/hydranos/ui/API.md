# Hydranos — Lua API

Hydranos is a service Spore; this tiny static view is only a launcher fallback
for hosts that open a Canvas surface. The real surfaces are the Hydranos web UI
(loopback `127.0.0.1:8199`, `hydranos.myc` through the mesh frontdoor) and the
host-side acquire IPC verbs (`acquire.add`, `acquire.list`, `acquire.commit`)
documented in `docs/man.md`.

## Entrypoint

| file | surface |
|---|---|
| `ui/status.lua` | static status/launcher fallback |

`M.name` is `hydranos-status` and `M.version` is `0.1.0`, mirroring
`spore.toml`; hosts may assert they match.

## Snapshot

`M.render(snapshot)` ignores its argument. The view is static: it reads no
host record, clock, file, socket, torrent, or service state, so the same table
is returned on every render.

## Render result

```lua
{
  revision = 1,
  title = "Hydranos",
  summary = "One-click BitTorrent acquire · digest-pinned · VFS provenance",
  items = {
- `Open http://127.0.0.1:8199/`
- `hydranos.myc / hydranos`
- `acquire.add · acquire.list · acquire.commit`
  },
}
```

## Actions

None. The status view is read-only and declares no actions; operating the
service is the adapters' job (`tools/hydranos-service.sh` for lifecycle,
`tools/hydranos-acquire.sh` for the acquire verbs), not the Lua surface's. In
particular the view never adds a torrent and never sees the Hydranos API key,
a magnet link, or a tracker passkey.

## Slots

None.

## Components

None of its own; the host renders the returned title, summary, and items.

## Theme/config

None read. Presentation (badge, colour, icon) comes from `spore.toml`.

## Stable ids

None declared by the view itself; the Spore id in `spore.toml`
(`dev.fungos.hydranos`) is the stable identity hosts should key on. Torrent
identity, where a host needs it, is the 40-hex info-hash returned by
`acquire.add` / `acquire.list`.

## Authority

None. No ambient authority is requested or used by `ui/status.lua`.
