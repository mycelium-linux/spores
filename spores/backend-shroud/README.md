# Shroud Backend

Run a service in a Shroud microVM with explicit config, TSDB and overlay mounts

![Shroud Backend](docs/backend-shroud.png)

- **Spore id:** `dev.fungos.backend-shroud`
- **Kind:** execution backend Spore
- **Adapter:** [`tools/shroud-service.sh`](tools/shroud-service.sh)

Declares the Shroud microVM isolation backend. The runtime owns the guest rootfs and mounts config read-only, TSDB explicitly, and binds the service endpoint to loopback or the Mycelium overlay. Fails closed when no Shroud runtime provider is present; never falls back to a host process.

## Commands

```sh
sh tools/shroud-service.sh plan NAME
```

See [`docs/man.md`](docs/man.md) for the service contract, lifecycle, safety
boundary and verification.

## License

MIT.
