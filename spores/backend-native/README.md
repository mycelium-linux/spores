# Native Backend

Supervise a trusted service binary as an unprivileged per-user native process

![Native Backend](docs/backend-native.png)

- **Spore id:** `dev.fungos.backend-native`
- **Kind:** execution backend Spore
- **Adapter:** [`tools/native-service.sh`](tools/native-service.sh)

Runs a verified binary directly as the invoking user, with explicit config/storage paths and a per-user systemd unit on Linux or LaunchAgent on macOS. No container daemon, no port mapping, no ambient network namespace.

## Commands

```sh
sh tools/native-service.sh install NAME --binary PATH [--arg ARG]... [--health-url URL]
```

See [`docs/man.md`](docs/man.md) for the service contract, lifecycle, safety
boundary and verification.

## License

MIT.
