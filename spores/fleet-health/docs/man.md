# fleet-health

Bounded probe checks that emit `soil:metrics` and change-only Unibus health and
alert frames.

## Usage

```text
GET /check?host=NAME[&probe=NAME=URL ...][&fail_threshold=N]
           [&recover_threshold=N][&timeout_ms=N][&min_interval_ms=N]
           [&now=MS][&no_notify=1]
```

`GET /check` performs one debounced pass over the configured probes and returns
the structured result as JSON. Without `probe`, the built-in public endpoints
are checked. `host` is the observing fleet node; it labels metrics and events,
scopes stored state and defaults to `local`. `min_interval_ms` defaults to
60000 for the HTTP trigger; a pass within the interval returns `skipped: true`
and keeps the last sample. A failed probe is a normal 200 result with
`fleet.state = "fail"`, not a crash.

## Policy

- HTTP `200..399` and `401` are healthy; transport failures and other statuses
  are failures.
- The first observation is always published.
- `fpl.node.health.v1` is published only on observed state changes.
- `soil.metrics.alert.v1` is published on `firing` after `--fail-threshold`
  consecutive failures and `resolved` after `--recover-threshold` consecutive
  successes. Defaults are 2 and 2.
- Tray notifications are best-effort; current `soil` hosts do not link the
  `soil:notify` publisher, so Unibus health/alert delivery and state persistence
  continue without it.
- Metrics carry `host` (the observer) and, for probe and per-host rollups,
  `target_host` (the URL authority being checked).
- State is stored in `soil:records` collection `fleet/health.state@1` scoped by
  `host`; deleting it only forces a fresh initial observation, never a false
  healthy state.

## Limits

The Spore cannot run system commands, read files, open sockets, or read
credentials. Mesh topology, connector state, shroud checks and Bob pool health
belong to host adapters or follow-up checks; this slice owns bounded HTTP
probes and their metrics/alerts/notifications.
