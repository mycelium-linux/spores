# Shroud Backend — Lua API

Execution-backend Spore declaring the Shroud microVM isolation contract. The adapter fails closed when no Shroud runtime provider is installed; it never falls back to a host process.

## Entrypoint

| file | surface |
|---|---|
| `ui/status.lua` | static status/launcher fallback |

`M.name` is `Shroud Backend` and `M.version` is `0.1.0`, mirroring `spore.toml`;
hosts may assert they match.

## Snapshot

`M.render(snapshot)` ignores its argument. The view is static: it reads no
host record, clock, file, socket, or service state, so the same table is
returned on every render.

## Render result

```lua
{
  revision = 1,
  title = "Shroud Backend",
  summary = "Run a service in a Shroud microVM with explicit config, TSDB and overlay mounts.",
  items = {
- `shroud-service.sh plan`
  },
}
```

## Actions

None. The status view is read-only and declares no actions; operating the
service is the adapter's job (see `docs/man.md`), not the Lua surface's.

## Slots

None.

## Components

None of its own; the host renders the returned title, summary, and items.

## Theme/config

None read. Presentation (badge, colour, icon) comes from `spore.toml`.

## Stable ids

None declared by the view itself; the Spore id in `spore.toml` is the stable
identity hosts should key on.

## Authority

None. No ambient authority is requested or used by `ui/status.lua`.
