# Kata Backend — Lua API

Execution-backend Spore declaring the Kata Containers microVM contract. The adapter fails closed when no Kata runtime provider is installed.

## Entrypoint

| file | surface |
|---|---|
| `ui/status.lua` | static status/launcher fallback |

`M.name` is `Kata Backend` and `M.version` is `0.1.0`, mirroring `spore.toml`;
hosts may assert they match.

## Snapshot

`M.render(snapshot)` ignores its argument. The view is static: it reads no
host record, clock, file, socket, or service state, so the same table is
returned on every render.

## Render result

```lua
{
  revision = 1,
  title = "Kata Backend",
  summary = "Run a service in a Kata Containers microVM for untrusted or host-isolated workloads.",
  items = {
- `kata-service.sh plan`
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
