# Native Spore delivery contract

Status: **gate blocked**. This is the Spore-side contract and acceptance
harness; the network implementation is owned by the existing Mycelium
DNS/iroh-tun/L3/lease/anycast/frontdoor work.

Canonical gate: Marbles `mycelium-xw9s` in `mycelium/avery/marbles`
(`owner:mycelium-network`). Dependencies include `mycelium-6sm2`,
`mycelium-wvew`, `mycelium-nj77`, `mycelium-6qrj`, `mycelium-jpeu`,
`mycelium-g8bn`, `SOIL-d2eg`, and the existing Theseus lifecycle work.
Do not create a competing network implementation.

## Rule

A Spore is delivered only when an install on one enrolled device publishes a
native service lease and name, another enrolled device resolves that name, and
the actual application responds. No acceptance may use:

- a localhost-only bind as the delivered endpoint;
- `/etc/hosts`, `curl --resolve`, an SSH tunnel, or a same-host alias;
- NGINX, a temporary HTTP server, or a hand-added per-app frontdoor route;
- a manual `routes.json` entry standing in for lease-derived publication.

Loopback is allowed only inside the host implementation when the native
publication path makes the app reachable without a user workaround.

## Proposed manifest surface

Exact spelling is for the Mycelium/Loam owner to settle. The install contract
needs at least:

```toml
[service]
name = "docs"          # label, composed by the zone; never a full foreign name
tier = "canary"        # dev | canary | stable, or the owner-approved equivalent
visibility = "fleet"   # fleet | public; public still needs the separate gate
auth = "required"      # default deny; required | optional | none
```

The manifest is validated at install. The installer is the only writer of the
native lease. Update, rollback, and uninstall reconcile the lease, DNS/route
and health; stale leases expire; a revoked identity is denied.

## Developer flow

1. Build/package the Spore with a declared service/tier/capabilities.
2. Install it with the supported native installer on a capable host.
3. Inspect `mycelium services --json` for the native lease and exact name.
4. Inspect `mycelium frontdoor status --json` for a derived route, not a
   manual override.
5. Inspect `mycelium dns zone --zone all --json` for the service record.
6. From a **different enrolled device**, resolve and interact with the app
   using the native name. Record URL, lease, resolver record, endpoint,
   identity, response, and denial/failure cases.
7. Update/rollback/uninstall and repeat lease/DNS/health reconciliation.
8. Test an expired lease and a revoked/unauthorized identity. They must fail
   closed.

Use `tools/check-native-spore-delivery.sh` as the cross-device harness. It
requires `SERVICE` and `REMOTE`; it has no local-only pass mode.

## Current evidence (2026-11-30)

- Studio `https://docs.myc/` returns `200` with `remote_ip=127.0.0.1` — a
  same-host alias, not cross-device delivery.
- Studio `mycelium services --json` contains no `docs.myc`, `sheets.myc`,
  `files.myc`, or `docs-legacy.myc` lease.
- Studio frontdoor health: `derived_routes=0`, `service_endpoints=0`.
- Studio DNS zone contains node records but no docs/sheets service records.
- Neo services/frontdoor likewise had no docs/sheets lease and
  `derived_routes=0` with 13 manual routes.
- Studio to Neo tailnet `100.120.101.5:443` timed out; SSH to Neo timed out
  during the same check.
- Therefore native install -> cross-device resolution/connection is **not
  accepted**. Local routes remain implementation detail, and public
  `docs.fpl.dev`/`sheets.fpl.dev` remain closed.

## Viewer deployment evidence (2026-11-30)

- Studio installed `dev.fungos.dfm` 0.2.0 under `~/.mycelium/spores`
  (package digest `a9a11bc9…`), Loam `127.0.0.1:8799`; the `viewer` lease is
  written and renewed for node `2fd5bf85…`.
- Studio `https://viewer.myc/` returns `403` without a client certificate and
  the real viewer with one. A Playwright mTLS browser rendered the actual
  `personal/transmog-viewer/sample_step_1.stp` and Files double-click opened it.
- Neo installed the same digest under `~/.mycelium/viewer-spores` with
  LaunchAgent `dev.fpl.viewer-loam` on `127.0.0.1:8799`; its viewer lease is
  written and renewed for node `3b993f12…`. `curl` mTLS returns 200, no-cert
  returns 403, and the LaunchAgent restart recovered.
- Both routes are **per-node** and use a local Loam upstream with
  `require_client_cert`. They are not a shared anycast tunnel.
- Native discovery is still blocked: Studio's `service_aliases` maps kind `web`
  to `x`, so two fresh web leases claim `x.myc` and the frontdoor rejects the
  whole refresh. Neo's `mycelium scan` stalls before refreshing the local
  catalog. No `derived_routes` are claimed.
- No public `viewer.fpl.dev`, public ingress, or arbitrary proxy was added.

## Preserve

Both Docs editors (`docs.myc` OpenDoc and `docs-legacy.myc` Notion-style block
Docs), Sheets, Files, and the model viewer remain intact. No editor, route,
content, or manual proxy is replaced by this contract.
