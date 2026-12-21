# Native Backend

The native backend runs a verified service binary directly as the invoking
unprivileged user. It is the default backend for trusted services such as
Prometheus on a build or personal host: no container daemon, no port mapping, no
network namespace and no root privilege.

## Contract

```text
sh tools/native-service.sh install NAME --binary PATH [--arg ARG]... [--env K=V]...
                       [--working-directory DIR] [--health-url URL]
                       [--ready-url URL] [--description TEXT]
sh tools/native-service.sh start|stop|restart|status|health|reload|uninstall|logs NAME
```

The adapter owns one service definition:

- Linux: `~/.config/systemd/user/fungos-NAME.service` (enabled, `Restart=on-failure`, `ExecReload=/bin/kill -HUP $MAINPID`)
- macOS: `~/Library/LaunchAgents/dev.fungos.NAME.plist`
- state/logs: `${XDG_STATE_HOME:-~/.local/state}/loam/backend-native/NAME/`
- `health` returns success only when both declared health and ready URLs answer `200`

It does not create a service registry, network route, identity or container. The
service binary owns its config, storage paths and listener; config updates are a
normal file write followed by `reload`.

## Prometheus migration

The production Prometheus service on Batty was moved from
`prom/prometheus:latest` Docker to this backend using the exact binary already
inside the container:

```sh
runtime/prometheus --version
# prometheus, version 3.6.0

sh tools/native-service.sh install prometheus \
  --binary ~/.local/share/fungos/prometheus/runtime/prometheus \
  --arg --config.file=~/.local/share/fungos/prometheus/config/prometheus.yml \
  --arg --storage.tsdb.path=~/.local/share/fungos/prometheus/tsdb \
  --arg --web.listen-address=192.168.1.40:9999 \
  --arg --storage.tsdb.retention.time=15d \
  --arg --storage.tsdb.retention.size=30GB \
  --arg --web.external-url=https://prom.fpl.dev \
  --health-url http://192.168.1.40:9999/-/healthy \
  --ready-url http://192.168.1.40:9999/-/ready
```

The existing TSDB directory moved to `prometheus/tsdb`, with 24 GB of history
intact. Rollback steps are recorded in `/home/ajmwagar/mon/PROMETHEUS-NATIVE-ROLLBACK.txt`.

## Safety

- No ambient privilege: the service runs as the invoking user, never root.
- No hidden execution backend: if the binary is missing or not executable,
  `install` refuses; if it exits, the supervising unit reports failure.
- `uninstall` stops and removes the unit and adapter state, leaving the service's
  declared data directories untouched.

License: MIT.
