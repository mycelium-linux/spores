# Scribe Canary transcript library

The deployed Canary uses the existing `scribe-ui` Spore and `soil` HTTP host, not
a second transcript store or index.

```text
https://scribe.myc/?q=<query>
https://scribe.myc/c/<source>/<date>/<capture-id>
```

- Data root: `~/.local/share/fungos/scribe-canary/vfs`, a VFS with
  `captures/<source>/<date>/<id>/` bundles.
- Service: `soil spore run . --mode http --listen 127.0.0.1:8088 --vfs-root ...`
  under the per-user LaunchAgent `dev.fungos.scribe-ui-canary`.
- Frontdoor route `scribe.myc` requires a verified client certificate and pins
  the local Canary listener. No public ingress.
- Search is the existing `soil:index` path (no independent index). Exact
  full-text and substring fallback are explicit; `mode=semantic` returns a
  typed `semantic_error` and falls back to full-text when the host has no
  embedding provider.
- Transcript turns carry speaker, start/end and a deep-link locator.
- A `captures/.../audio.wav` source is served by `/api/audio` with
  `content-type`, `content-length`, and `accept-ranges`; clicking a turn or a
  search result seeks the player to that segment.
- ACL is the VFS/Desktop boundary; rejected paths return 404/400 before any
  snippet or audio bytes.
