# Kata Backend

The Kata Backend Spore declares the Kata Containers execution backend for Loam services: the
runtime owns a guest rootfs/microVM, explicit read-only config and TSDB mounts,
and a listener bound only to loopback or the Mycelium overlay. The service Spore
keeps its own config, health, metrics and route contracts.

## Status

The backend package is installable from the Spore Store now. Its host adapter
(`tools/kata-service.sh`) currently fails closed with exit 78 when no Kata Containers runtime
provider is installed:

```text
usage: sh tools/kata-service.sh {plan|install|start|stop|restart|reload|status|health|uninstall} NAME [options]
```

No fallback to a host process is allowed: an absent runtime is an explicit
refusal, not a silent downgrade.

## Intended lifecycle

```text
plan NAME
  -> validate runtime provider, rootfs/OCI digest, mounts, listener and grants
install NAME ...
  -> verify artifact, write backend spec, start supervised microVM
start | stop | restart | status | health
reload NAME
  -> send service reload through the guest/host broker
uninstall NAME
  -> stop and remove backend instance, preserve declared data
```

The adapter must not own the Spore Store, metric registry, identity or DNS route;
those stay with Loam, the service Spore and Mycelium.

License: MIT.
