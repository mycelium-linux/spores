# Files → viewer open-with contract

Status: **implemented and deployed on Studio as `viewer.myc`** with a matching
Files action. The viewer is also installed per-node on Neo when reachable; the
shared cross-device tunnel remains gated. Files files are now edited in this
lane for the contract below.

## What was tested

The viewer loads a scene from the actual `files.myc` VFS, not a bundled scene:

```sh
# files.myc VFS (also reachable through the loopback entry at :48904)
curl -k 'https://files.myc/api/vfs/read?path=transmog-viewer/liftpin.json&desktop=personal'

# viewer launched with a scoped handle + observed version
open 'http://127.0.0.1:48912/?file=liftpin.json&version=1&desktop=personal'
```

The viewer calls the **same-origin** `/api/vfs/read` endpoint. The response
returns `path`, `text`, `size`, `media_type` and `version`. The viewer rejects a
version mismatch instead of silently showing a newer file under an older handle.

## Contract

A Files launch is a **scoped VFS handle**, not a URL:

```text
viewer.myc/?file=<desktop-relative-path>&object=<content-id>&version=<observed-version>&desktop=<desktop-id>
```

- `file` is a Desktop-relative path under the viewer Spore's declared
  `[web] vfs_root` (`transmog-viewer`); the viewer strips that prefix and the
  host enforces the boundary. It is not an arbitrary path, an `http(s)` URL, or
  a filesystem path. `object` is provenance only.
- `version` is the `version` returned by `files.myc` `api/vfs/list`/`read`. The
  viewer verifies it before rendering.
- `desktop` is the Files desktop id; the host prefixes it and enforces the
  desktop boundary.
- The viewer never receives or forwards a browser credential, cookie jar, or
  storage token. It only reads the one scoped object through the host API.
- A CAD source is read only with its authorized companion
  `<source>.scene.json` produced from that exact VFS source/version. If the
  companion is absent the viewer refuses explicitly. On-demand streaming
  conversion remains future work; no fake geometry is drawn.

## Files owner work (now done)

1. Files exposes **Open in Model Viewer** from double-click, Enter, selection
   bar, context menu, and preview.
2. Files sends the Desktop-relative `file`, observed `version`, `desktop`, and
   optional content id; it never sends a browser URL, host path, or credential.
3. CAD sources launch from their authorized companion scene; absent conversion
   is a typed refusal, not placeholder geometry.
4. The route policy is installed only with the native package/lease; no public
   `viewer.fpl.dev`.

## Route status

Studio: native package installed under `~/.mycelium/spores`, Loam listener
`127.0.0.1:8799`, `viewer` lease published and renewed, frontdoor route requires
a verified client certificate. `viewer.myc` returns `403` without a certificate
and the actual viewer with one. Neo has the same package installed when the node
is reachable; the shared tunnel is still gated by the cross-node delivery work.
No public `viewer.fpl.dev` and no public ingress.
