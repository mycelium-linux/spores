# fleet-health

A Spore for the observation and alert half of the fleet feed. It probes a small
set of allowlisted URLs on demand through its HTTP trigger route, emits
`soil:metrics`, and records change-only `fpl.node.health.v1` frames and
`soil.metrics.alert.v1` transitions on `soil:unibus`.

```text
GET /check?host=... ─▶ soil:http checks ─▶ soil:metrics
                                      ├─▶ soil:records (per-host transition state)
                                      └─▶ soil:unibus: fpl.node.health.v1 + soil.metrics.alert.v1
```

This replaces the `fpl-node-health` shell probe path. The host owns the origin
allowlist, records store, Unibus session, clock and `/metrics` endpoint; the
Spore owns the bounded policy and the event shape. `GET /check` is intended to
be driven by the host's timer or by a Prometheus scrape adapter with a debounce
interval.

## Run

```sh
curl -sS -H 'Host: fleet-health.local' \
  'http://127.0.0.1:19600/check?host=pris&probe=fpl.dev=https%3A%2F%2Ffpl.dev%2F'
```

Without `probe`, it checks the built-in FPL public endpoints (`fpl.dev`,
`sso.fpl.dev`, `ai.fpl.dev`, `edge-canary.fpl.dev`, `mcp.fpl.dev`). The host must
allow those origins through `soil:http`; a denied origin is a failed check, not
a pass. `min_interval_ms` defaults to 60s for the HTTP trigger; pass
`min_interval_ms=0` to force a check, or a larger value to debounce more.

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

`soil:records` collection `fleet/health.state@1` stores per-host fleet state and
per-host/per-probe state, including the previous observed state, consecutive
failure/success counts, the active alert id and any notification id. Keys are
scoped by `host`, so two observers sharing the collection never overwrite one
another's alerts.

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

The Spore imports `soil:http`, `soil:metrics`, `soil:records`, `soil:time`, and
`soil:unibus`, and exports `wasi:http/incoming-handler` for the `/check` route.
It has no socket, process, environment, credential or raw-filesystem authority.
The host's `soil:http` allowlist is the network boundary; the Unibus grant is
the only publication path.
