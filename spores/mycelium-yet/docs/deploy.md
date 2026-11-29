# Internal deployment gate

The artifact is a read-only projection. Deploying it does not make the claims
true and does not write to Marbles, Loam or VFS.

## Preconditions

1. PR reviewed by an owner other than the author.
2. CI green for the Spore workspace and the Lua fixture.
3. Access decision recorded: loopback only, or a named internal `*.myc` route
   with the gateway's existing access policy. No public ingress.
4. Snapshot regenerated with `tools/capture.sh` and the resulting canonical task
   mapping checked against the two books.

## Loopback internal check

```sh
cargo build -p spore-serve
target/debug/spore-serve \
  --root spores/mycelium-yet \
  --view ui/yet.lua \
  --snapshot spores/mycelium-yet/examples/snapshot.lua \
  --sdk . \
  --bind 127.0.0.1:8806
curl -fsS http://127.0.0.1:8806/health
curl -fsS http://127.0.0.1:8806/readiness/ >/dev/null
curl -fsS 'http://127.0.0.1:8806/scene.json?w=1200&h=900' | jq -e '.nodes | length > 0'
```

The loopback check is not a gateway route. A `yet.myc` route is a separate
change to `~/.mycelium/gateway/routes.json` and the local CA; it must not be
added silently. The route is useful only after the access gate is explicit.

## What to report

- PR URL, commit, CI result and reviewer.
- Exact snapshot hash and `captured` value.
- Evidence/unknown/regression counts and verdict.
- Canonical task IDs that were mapped, and any task that failed to resolve.
- Whether deployment is loopback-only or has a named internal route.
- No claim of public availability.
