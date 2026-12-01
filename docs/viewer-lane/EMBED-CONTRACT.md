# Scoped viewer embed contract

`viewer.myc` can be embedded by the ERP/RFQ/quoting owner without exposing VFS
credentials, file bytes, or a second renderer. The same URL works for a Files
double-click.

## Launch URL

```text
https://viewer.myc/?file=<desktop-relative-path>&version=<observed-version>&desktop=<desktop-id>[&embed=1]
```

- `file` is a Desktop-relative VFS path. It is never a host path, URL, or
  provider locator.
- `desktop` selects the existing VFS Desktop boundary. The viewer calls the
  same-origin `/api/vfs/list`, `/api/vfs/read`, and `/api/vfs/raw` endpoints;
  the host applies the Desktop ACL.
- `version` is the exact version observed by Files/Quotron. The viewer verifies
  it before reading bytes and refuses a stale handle (typed `VFS version
  changed`). Embedded launches require it.
- `embed=1` is required for a framed launch (or the viewer detects a parent
  frame). The parent origin must be in the viewer allowlist below. A denied
  frame gets a typed `Embedding origin … is not allowed` error and reads no VFS
  file.
- The viewer never receives a client certificate, cookie jar, storage token,
  SSH credential, or arbitrary URL. The frontdoor still requires a verified
  client identity; no bypass is added.

## Allowed embed origins

Current allowlist in `spores/dfm-report/web/index.html`:

```text
https://quotron.myc
https://erp.myc
https://rfq.myc
https://quotron.fpl.dev
http://127.0.0.1:4173
http://localhost:4173
```

Quotron local instances on `127.0.0.1:4173` are verified. A sibling origin on
`127.0.0.1:4174` is denied and receives `viewer:error`; no model is read.
Adding an origin is an ERP-owner decision, not an implicit trust grant.

The origin check is a browser-side defense-in-depth gate. The authoritative
boundary is the frontdoor mTLS identity plus the host Desktop/VFS ACL. A future
host response header (`frame-ancestors`/`X-Frame-Options`) is still required for
hard framing enforcement; it is not claimed here.

## postMessage

The viewer emits to `window.parent` with the exact parent origin, never `*`:

```json
{
  "source": "mycelium-viewer",
  "type": "viewer:ready",
  "file": "viewer-examples/revision.step",
  "version": 2,
  "desktop": "personal",
  "kind": "mesh",
  "triangles": 1129
}
```

Drawing launches use `kind: "drawing"`, `format: "dxf"` or `"svg"`. Failures
emit:

```json
{ "source": "mycelium-viewer", "type": "viewer:error", "message": "…" }
```

No file bytes, content id, storage credential, or session token cross the
boundary.

## Format behavior

| Format | Rendering | Notes |
|---|---|---|
| STEP/STP, IGES/IGS | OCCT importer WASM; source-bound triangle mesh | Arbitrary authorized VFS source, no sidecar required |
| STL | Bounded binary/ASCII STL parser | Arbitrary authorized VFS source |
| DXF | 2D entity renderer (LINE/CIRCLE/ARC/POLYLINE) | Real vector drawing, no invented 3D |
| SVG | Sanitized SVG sheet | Scripts/foreignObject/external hrefs removed |
| JSON scene | Existing DFM scene projection | Keeps the original viewer path |

Unsupported CAD extensions are refused explicitly. No placeholder geometry is
painted.

## Real examples

VFS root `personal/viewer-examples/`:

| Path | Current revision | Source |
|---|---|---|
| `revision.step` | 2 (v1 replaced by v2) | benign TAG sample 2 |
| `revision.stl` | 2 (v1 replaced by v2) | Transmog standoff STL |
| `revision.dxf` | 4 (v1–v3 replaced by v4) | Quotron bracket DXF |
| `revision.svg` | 2 (v1 replaced by v2) | PLATE V3 FEMALE drawing |

Companion first revisions are preserved as `revision-v1.step`,
`revision-v1.stl`, `revision-v1.dxf`, and `revision-v1.svg`. Both the v1
companion and current `revision.*` render in the live browser (STEP 1,142 vs
1,129 tris; STL 140 vs 384 tris; DXF and SVG visibly different drawings). A
stale `version=1` for the current `revision.step`/`revision.stl` is rejected
after the second write.

## Quotron integration

Quotron should store the scoped `(desktop, file, version)` on the RFQ, then:

```html
<iframe
  src="https://viewer.myc/?file=<encoded>&version=<version>&desktop=<desktop>&embed=1"
  title="Scoped model"
  sandbox="allow-scripts allow-same-origin"
></iframe>
```

and listen for `viewer:ready`/`viewer:error`. It must not copy file bytes into
the quote response or replace the viewer renderer. The existing Quotron
`elmers-embed.json` contract remains the owner of RFQ/quote state; the viewer
adds only the scoped model surface.
