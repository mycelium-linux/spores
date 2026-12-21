# Prometheus

Prometheus for Loam Spores: `soil:metrics` auto-discovery, `file_sd` targets and
`prom.myc` / `prom.fpl.dev` service identity.

![Prometheus Spore](docs/prometheus.png)

![Prometheus Spore on a narrow viewport](docs/prometheus-mobile.png)

- **Spore id:** `dev.fungos.prometheus`
- **Surface:** `prometheus` (`web`)
- **Anycast:** `prom.myc` / kind `prometheus`
- **Public UI:** https://prom.fpl.dev/
- **Adapter:** [`tools/prometheus-spool.sh`](tools/prometheus-spool.sh)

## How it works

Every Spore granted `soil:metrics` has a host-owned registry whose Prometheus
text is served at Loam's `/metrics` host probe. `prometheus-spool.sh` scans
installed Spores, starts each granted `[http]` Spore through
`soil spore run --mode http`, and puts a small `socat` relay in front so the
Spore's declared vhost arrives as the Host header. It writes one `file_sd` JSON
file with `spore_id`, `spore_version`, `spore_digest` and `spore_host` labels
and asks Prometheus to reload.

```sh
sh spores/prometheus/tools/prometheus-spool.sh serve \
  --spores-root ~/.local/share/fungos/spores \
  --soil /path/to/soil \
  --bind 192.168.1.40 --file-sd-dir ~/mon/prometheus-rules/loam-spores \
  --reload-cmd 'sh /home/ajmwagar/.local/share/fungos/backend-native/native-service.sh reload prometheus'
```

Add the `file_sd_configs` job in `docs/man.md` to the Prometheus config. The
native backend service reads
`/home/ajmwagar/mon/prometheus-rules` directly; mount the same directory into the service frontdoor if it runs elsewhere.

## Try it

```sh
soil install --id dev.fungos.prometheus --json
sh spores/prometheus/tools/prometheus-spool.sh scan --soil /path/to/soil
curl -fsS 'http://127.0.0.1:9999/api/v1/targets?state=active'
```

See [`docs/man.md`](docs/man.md) for routes, lifecycle, validation and safety
boundaries.

## License

MIT.
