# Kata Backend

Run a service in a Kata Containers microVM for untrusted or host-isolated workloads

![Kata Backend](docs/backend-kata.png)

- **Spore id:** `dev.fungos.backend-kata`
- **Kind:** execution backend Spore
- **Adapter:** [`tools/kata-service.sh`](tools/kata-service.sh)

Declares the Kata Containers microVM backend for services that should not share the host kernel directly. The runtime owns the guest rootfs, explicit config/TSDB mounts and network binding; the Spore adapter fails closed when no Kata runtime provider is installed.

## Commands

```sh
sh tools/kata-service.sh plan NAME
```

See [`docs/man.md`](docs/man.md) for the service contract, lifecycle, safety
boundary and verification.

## License

MIT.
