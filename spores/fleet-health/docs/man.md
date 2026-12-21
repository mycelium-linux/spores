# fleet-health

Bounded probe checks that emit `soil:metrics`, change-only Unibus health and
alert frames, and down/recovery notifications.

## Usage

```text
fleet-health once [--host NAME] [--probe NAME=URL ...]
                  [--fail-threshold N] [--recover-threshold N]
                  [--timeout-ms N] [--now MS] [--no-notify]
```

`once` performs one pass over the configured probes. Without `--probe`, the
built-in public endpoints are checked. `--host` is the observing fleet node; it
labels metrics and events, scopes stored state and defaults to `local`.

Exit status is zero only when the run completed; a failed probe is reported in
the result and in Unibus/notify, not treated as a crash. Use the host timer or
Pulse to run `once` on a cadence.

## Policy

- HTTP `200..399` and `401` are healthy; transport failures and other statuses
  are failures.
- The first observation is always published.
- `fpl.node.health.v1` is published only on observed state changes.
- `soil.metrics.alert.v1` is published on `firing` after `--fail-threshold`
  consecutive failures and `resolved` after `--recover-threshold` consecutive
  successes. Defaults are 2 and 2.
- `soil:notify` gets one notification per probe incident; recovery updates the
  same notification. Pass `--no-notify` to suppress tray delivery.
- Metrics carry `host` (the observer) and, for probe and per-host rollups,
  `target_host` (the URL authority being checked).
- State is stored in `soil:records` collection `fleet_health.state` scoped by
  `--host`; deleting it only forces a fresh initial observation, never a false
  healthy state.

## Limits

The Spore cannot run system commands, read files, open sockets, or read
credentials. Mesh topology, connector state, shroud checks and Bob pool health
belong to host adapters or follow-up checks; this slice owns bounded HTTP
probes and their metrics/alerts/notifications.
