#!/bin/sh
# Shroud microVM backend contract. Fails closed until a Shroud runtime provider
# and its host adapter are installed; it never falls back to a host process.
set -eu
case "${1:-}" in
  --help|-h|help)
    echo "usage: shroud-service.sh {plan|install|start|stop|restart|reload|status|health|uninstall} NAME [options]"
    exit 0 ;;
  plan)
    echo "shroud-service: plan NAME requires shroud runtime provider (not wired on this host)" >&2
    exit 78 ;;
  *)
    echo "shroud-service: unavailable: install a Shroud runtime provider before using the Shroud backend" >&2
    exit 78 ;;
esac
