# fleet-health

A Spore for the observation and alert half of the fleet feed. It probes a small
set of allowlisted URLs, emits `soil:metrics`, records change-only
`fpl.node.health.v1` frames, and turns sustained failures into
`soil.metrics.alert.v1` transitions and `soil:notify` tray items.

```text
soil:http ─▶ checks ─▶ soil:metrics
                 ├─▶ soil:records (transition/alert/notification state)
                 ├─▶ soil:unibus: fpl.node.health.v1 + soil.metrics.alert.v1
                 └─▶ soil:notify: down / recovered notification
```

This replaces the `fpl-node-health` shell script for HTTP probes. The host owns
the origin allowlist, records store, Unibus session, notification broker and
clock; the Spore owns the bounded policy and the event shape.

## Run

```sh
fleet-health once --host pris \
  --probe fpl.dev=https://fpl.dev/ \
  --probe mcp.fpl.dev=https://mcp.fpl.dev/health
```

Without `--probe`, it checks the built-in FPL public endpoints (`fpl.dev`,
`sso.fpl.dev`, `ai.fpl.dev`, `edge-canary.fpl.dev`, `mcp.fpl.dev`). The host must
allow those origins through `soil:http`; a denied origin is a failed check, not
a pass.

A check is healthy for HTTP `200..399` and `401` (the existing probe contract).
Every run emits `soil:metrics` with `host` set to the observing host from
`--host` and `target_host` set to the probed URL authority:

- `fleet_health_probe_checks_total{probe,host,target_host}`
- `fleet_health_probe_up{probe,host,target_host}`
- `fleet_health_probe_latency_ms{probe,host,target_host}`
- `fleet_health_probe_failures_total{probe,host,target_host}`
- `fleet_health_alert_active{probe,host,target_host}`
- per target host (per `target_host` seen in this run):
  - `fleet_health_host_probes_total{host,target_host}`
  - `fleet_health_host_probes_failing{host,target_host}`
  - `fleet_health_host_up{host,target_host}`
  - `fleet_health_host_latency_ms{host,target_host}` (slowest probe for that host)
- per observing host:
  - `fleet_health_probes_total{host}`
  - `fleet_health_probes_failing{host}`
  - `fleet_health_fleet_up{host}`

`host` is the fleet node running the check; `target_host` is the endpoint host
being checked. Thus one observer reports a per-host rollup for every target host
it watches, and each observing node's series are labeled with its own host.

## Change-only events and debouncing

`soil:records` collection `fleet_health.state` stores per-host fleet state and
per-host/per-probe state, including the previous observed state, consecutive
failure/success counts, the active alert id and the notification id. Keys are
scoped by `--host`, so two observers sharing the collection never overwrite one
another's alerts or notifications.

- `fpl.node.health.v1` is published only when the observed state changes, with
  the existing `host`, `stream`, `subject`, `state`, `detail`, `observer`,
  `observed_at_unix_ms` and `idempotency_key` fields.
- `soil.metrics.alert.v1` is published only on an alert transition:
  `firing` after `--fail-threshold` consecutive failures (default 2), `resolved`
  after `--recover-threshold` consecutive successes (default 2).
- A notification is published on `firing` and updated in place (same thread and
  group key) on `resolved`, so recovery does not create a second unrelated
  alert. `--no-notify` skips tray delivery while still publishing Unibus
  events.

A stale or missing state record is treated as unobserved, not healthy: the
first run always publishes the initial observation.

## Capabilities

The Spore imports only `soil:http`, `soil:metrics`, `soil:records`, `soil:time`,
`soil:unibus`, and `soil:notify`. It has no socket, process, environment,
credential or raw-filesystem authority. The host's `soil:http` allowlist is the
network boundary; the Unibus grant is the only publication path.
