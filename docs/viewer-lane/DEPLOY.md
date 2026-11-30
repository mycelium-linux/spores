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

## Current deployment (2026-11-30)

| Node | Identity | Install | Listener | Lease | Authentication | Exact URL |
|---|---|---|---|---|---|---|
| Studio | `2fd5bf85bb21f71baae31a02beb0b34adb09be50c375975c0bf721588dcd2e5f` | `~/.mycelium/spores` | `loamd` `127.0.0.1:8799` | `service/.../application/viewer`, TTL 240, renewed | frontdoor client cert (403 without) | `https://viewer.myc/?file=...&version=...&desktop=...` |
| Neo | `3b993f1297314b3104517da1bcd10515162db0f5510986b333c722ae2717573a` | `~/.mycelium/viewer-spores` via LaunchAgent `dev.fpl.viewer-loam` | `loamd` `127.0.0.1:8799` | `service/.../application/viewer`, TTL 240, renewed | frontdoor client cert (403 without) | `https://viewer.myc/?file=...&version=...&desktop=...` |

Both nodes use the reviewed package digest
`a9a11bc91361cd23948ad1a1a4149cabc339debec62cfba26f901f75c3276a96`.
Studio uses the existing general `dev.mycelium.loamd`; Neo uses a dedicated
per-node LaunchAgent so the viewer does not require a cross-node tunnel. This is
per-node delivery, not a shared anycast endpoint.

Studio's frontdoor refresh is blocked by the duplicate `web -> x` alias
described above, so the Studio route pins the local Loam listener. Neo's
`mycelium scan` also stalls before refreshing the local service catalog, so its
route uses the same local listener pin. The native lease file is written and
renewed on both nodes; the persisted route is an auth/upstream policy overlay,
not a public proxy.

Verified:

```text
Studio: 403 no cert; 200 with client cert; 200 docs.myc with client cert
Studio: Playwright mTLS rendered sample_step_1.stp; Files double-click opened it
Neo:    403 no cert; 200 with client cert
Neo:    headless Chrome rendered sample_step_1.stp from the local listener
Neo:    LaunchAgent restart pid 44917 -> 79730; mTLS still 200
```

## Browser client identity (P0)

A client certificate that is valid to the frontdoor can still be invisible to
Safari. macOS's `ssl-client` identity policy does not offer a certificate whose
only EKU is `clientAuth`; an identity with `clientAuth` **and** `serverAuth`
(or no EKU) is selectable. The original operator certs were clientAuth-only, and
Studio had no operator identity in the login Keychain at all. The result was a
browser saying `client certificate required` even though curl with the PEM
worked.

The durable fix is `docs/viewer-lane/tools/install-browser-identity.sh`:

```sh
docs/viewer-lane/tools/install-browser-identity.sh --dry-run
docs/viewer-lane/tools/install-browser-identity.sh
```

It reuses the existing operator key and local frontdoor CA, re-signs the same CN
with `clientAuth,serverAuth`, imports the identity into the login Keychain for
Safari, and verifies that `security find-identity -p ssl-client` offers it. It
adds no trust setting and does not touch the CA trust store. If the login
Keychain is locked (as on a headless/locked Mac), it fails with that exact
reason and makes no change; unlock the GUI session and rerun.

Verified on Studio: normal Safari, no URL query, `https://viewer.myc/` loaded
the actual viewer after the identity install. `https://docs.myc/` accepts the
same identity. Neo needs the same script run from its GUI session; its login
Keychain was locked over SSH and import correctly failed closed.
