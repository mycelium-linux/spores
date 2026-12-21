#!/bin/sh
# Kata Containers microVM backend contract. Fails closed until a Kata runtime
# provider and its host adapter are installed; never falls back to a host process.
set -eu
case "${1:-}" in
  --help|-h|help)
    echo "usage: kata-service.sh {plan|install|start|stop|restart|reload|status|health|uninstall} NAME [options]"
    exit 0 ;;
  plan)
    echo "kata-service: plan NAME requires Kata runtime provider (not wired on this host)" >&2
    exit 78 ;;
  *)
    echo "kata-service: unavailable: install a Kata runtime provider before using the Kata backend" >&2
    exit 78 ;;
esac
