# viewer.myc deployment contract

`viewer.myc` is a native installed Spore, not a public site. The package is
`spores/dfm-report` in `mycelium-linux/spores`; it declares:

```toml
[launch]
default = "web"
surfaces = ["web", "canvas", "native"]

[[surfaces]]
name = "web"
kind = "web"
entry = "web/index.html"

[web]
vfs_root = "transmog-viewer"

[anycast]
name = "viewer"
kind = "viewer"
alpns = ["soil/http/1"]
ttl_secs = 240
```

## Install shape

On each node, the package installs into the Loam Spore root with
`loam install ... --allow-unsigned-dev` (the current package is unsigned-dev)
and a Loam listener bound to loopback only. Loam publishes the `viewer` lease
with this node's Mycelium identity and renews it every TTL/3. The frontdoor
route is a policy overlay with **no public upstream**:

```json
{
  "name": "viewer",
  "hosts": ["viewer.myc"],
  "upstream": ["http://127.0.0.1:8799"],
  "service_kind": "viewer",
  "priority": 10,
  "require_client_cert": true
}
```

The loopback upstream is the local Loam listener. A client certificate signed
by the frontdoor client CA is mandatory; an unauthenticated request gets `403`.
Do not add `viewer.fpl.dev`, a public ingress, or a new proxy.

## Why the loopback upstream is pinned on Studio

Studio's Mycelium `service_aliases` currently maps service kind `web` to `x`.
Two installed web-kind leases (`studio` and `x`) therefore both claim `x.myc`;
the frontdoor refuses the whole service refresh. `viewer` is a distinct kind and
its lease is present, but the shared refresh failure means a discovery-only
route would be intermittent. The local upstream is the same native Loam
listener, pinned only to keep the app reachable while that unrelated duplicate
alias is corrected. It is not a second service or a public proxy.

## Launch contract

```text
https://viewer.myc/?file=<desktop-relative>&version=<n>&desktop=<desktop>
```

- `file` stays under the declared `transmog-viewer` root; cross-Desktop reads
  fail with `not found` from the host.
- `.json` is a scene. CAD/mesh sources require `<source>.scene.json` from the
  same source and version; otherwise the viewer shows a typed refusal.
- `Files` exposes the same action from double-click, Enter, selection bar and
  context menu. It never sends a host path, URL, or client credential.

## Checks

```sh
loam plugin pack spores/dfm-report
loam install spores/dfm-report --root ~/.mycelium/spores --allow-unsigned-dev
mycelium services --kind viewer --json
curl -k --cert <client.pem> --key <client-key.pem> \
  'https://viewer.myc/?file=transmog-viewer/liftpin.json&version=1&desktop=personal'
curl -k -o /dev/null -w '%{http_code}\n' https://viewer.myc/   # 403
```
