# Prometheus

Prometheus is the metrics store and query surface for Loam Spores. This Spore
registers the Prometheus service, carries its catalog/runbook/media, claims the
`prom` / `prometheus` anycast name, and ships the host adapter that discovers
Spores granted `soil:metrics` and projects them into Prometheus `file_sd`
targets.

Prometheus itself remains the canonical metrics runtime. The Spore does not
reimplement a metric registry, query engine, alert evaluator, or second
`soil:metrics` host. Loam owns each Spore's `soil:metrics` registry and its
`/metrics` host probe; Prometheus scrapes the host probe and stores the series.

## Routes and identity

- Public UI: `https://prom.fpl.dev/` behind the existing Palisade vouch SSO.
- Mesh name: `prom.myc` / `prometheus` (ALPN `soil/http/1`, TTL 240s).
- Health and readiness: `/-/healthy`, `/-/ready`.
- Prometheus runtime: Loam `native` backend unit on Batty (`fungos-prometheus.service`), listening `0.0.0.0:9999` (LAN and mesh), reachable at `prom.myc` and `prom.fpl.dev`
  binary extracted from the previous verified image, config `/home/ajmwagar/.local/share/fungos/prometheus/config/prometheus.yml`,
  retention 15d / 30GB, external URL `https://prom.fpl.dev`.

The Mycelium lease identity is published by
`mycelium-prometheus-lease.service` with kind `prometheus`, endpoint
`http://100.70.187.127:9999`, and capabilities `prometheus.query` and
`prometheus.ui`. The Studio Palisade frontdoor discovers that lease through
`service_kind = "prometheus"` and routes `https://prom.myc/` to it; no
hardcoded per-client route is needed. The public `https://prom.fpl.dev/` route
continues through the existing Palisade vouch SSO boundary.

## Install and lifecycle

```sh
soil install --id dev.fungos.prometheus --json
soil status --root ~/.local/share/fungos/spores
```

From a checkout without the Store:

```sh
loam install spores/prometheus --root ~/.local/share/fungos/spores --allow-unsigned-dev
loamd serve --root ~/.local/share/fungos/spores --web-listen 127.0.0.1:8799
```

Store install/update/rollback/uninstall and Loam generations handle the package
tree atomically. Removing the package stops serving the Spore surface; the
Prometheus service unit on Batty (`fungos-prometheus.service`) is never stopped or reconfigured by
install or uninstall alone.

## Automatic `soil:metrics` configuration

A Spore opts in with:

```toml
[grants]
"soil:metrics" = "publish counters and gauges for this service"
```

and declares its name in `[http] hosts = ["..."]`. Loam serves the host-owned
`/metrics` probe for that vhost. Prometheus refuses a per-target `Host` header,
so the Spore adapter keeps the declared vhost true with a loopback socat relay:

```text
Prometheus target 127.0.0.1:19700
  -> socat relay (injects Host: <spore vhost>)
  -> soil spore run --mode http --listen 127.0.0.1:19600
  -> Loam host /metrics (host-owned registry)
```

Run the shell adapter on the host that owns Prometheus:

```sh
sh spores/prometheus/tools/prometheus-spool.sh serve \
  --spores-root ~/.local/share/fungos/spores \
  --soil /path/to/soil \
  --file-sd-dir /home/ajmwagar/mon/prometheus-rules/loam-spores \
  --reload-cmd 'sh /home/ajmwagar/.local/share/fungos/backend-native/native-service.sh reload prometheus'
```

The Prometheus config needs one `file_sd_configs` job:

```yaml
scrape_configs:
  - job_name: loam-spores
    file_sd_configs:
      - files:
          - /home/ajmwagar/mon/prometheus-rules/loam-spores/*.json
```

The native service reads `/home/ajmwagar/mon/prometheus-rules` directly; use the
`native` backend Spore for lifecycle/reload and the adapter writes `loam-spores.json` without a new
mount. Native Prometheus runs on the same host as the adapter, so the default
`--bind 127.0.0.1` is the normal setting; pass `--bind ADDR` only when Prometheus
is reached through another interface or container bridge. A persistent
`fungos-prometheus-spool.service` runs the adapter on Batty with loopback relays
and reloads Prometheus through the native backend. Each target carries labels
`spore_id`, `spore_version`, `spore_digest`, `spore_host`, and `source=loam-spores`.

Inspect the scan without starting anything:

```sh
sh spores/prometheus/tools/prometheus-spool.sh scan --soil /path/to/soil
```

The adapter starts only Spores that both declare the `soil:metrics` grant and
have a `[module]` + `[http] hosts`; it never opens a guest socket, never reads a
metrics registry itself, and stops the gateway/relay for a removed Spore on the
next reconcile. Spores without the grant are not scraped.

## Verification

1. Confirm the Prometheus runtime is healthy:
   ```sh
   curl -fsS -H 'Host: prom.fpl.dev' http://127.0.0.1:9999/-/healthy
   curl -fsS -H 'Host: prom.fpl.dev' http://127.0.0.1:9999/-/ready
   ```
2. Run a granted probe Spore (`dev.fungos.health-smoke`), reconcile, and check
   that a target with its labels appears in Prometheus:
   ```sh
   curl -fsS 'http://127.0.0.1:9999/api/v1/targets?state=active'
   # health-smoke emits its counter when the probe Spore answers a request:
   curl -fsS -H 'Host: health-smoke.local' http://127.0.0.1:19600/ >/dev/null
   curl -fsS 'http://127.0.0.1:9999/api/v1/query?query=health_smoke_answered_total'
   ```
3. Remove the Spore and confirm the target leaves `file_sd/loam-spores.json`
   on the next reconcile.

## Safety and boundaries

- No ambient authority: the Spore package has no module, no network grant and no
  host process permission. The adapter is a host-side operator tool, not guest
  code.
- No second registry: the `soil:metrics` registry and Prometheus text rendering
  stay owned by Loam; Prometheus stores and queries the scraped series.
- No credential copying: the adapter does not touch Prometheus secrets, the
  Bifrost token, or SSO material. `prom.fpl.dev` keeps the existing Palisade
  vouch auth boundary.
- Uninstall/reconcile stops only processes the adapter started; it never stops
  the managed Prometheus service unit.

License: MIT.
