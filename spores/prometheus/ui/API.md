# Prometheus — Lua API

Prometheus is a service Spore; this tiny static view is only a launcher fallback for hosts that open a Canvas surface. The real surface is the web UI and the `prom.myc` / `prom.fpl.dev` service identity.

## Entrypoint

| file | surface |
|---|---|
| `ui/status.lua` | static status/launcher fallback |

`M.name` is `prometheus-status` and `M.version` is `0.1.0`, mirroring `spore.toml`;
hosts may assert they match.

## Snapshot

`M.render(snapshot)` ignores its argument. The view is static: it reads no
host record, clock, file, socket, or service state, so the same table is
returned on every render.

## Render result

```lua
{
  revision = 1,
  title = "Prometheus",
  summary = "Loam Spore metrics · soil:metrics auto-discovery",
  items = {
- `Open https://prom.fpl.dev/`
- `prom.myc / prometheus`
- `file_sd targets carry spore_id labels`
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
