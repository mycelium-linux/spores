# Files UI contract

The Files Spore has two surfaces over the same canonical VFS:

- Canvas: `ui/files.lua`, the census scene used by the desktop wall.
- Web: `web/drive.html`, the responsive file browser served by Loam's static
  web host. It is plain HTML/CSS/JS and has no second file store or frontend
  framework.

## URL contract for home.myc / m.fpl.dev parity

The web surface is scoped to one Desktop:

```text
/?desktop=<desktop-id>&path=<path-relative-to-that-desktop>
```

- `desktop` is required for a workspace-root surface. Without it the host
  returns `400` rather than listing every Desktop.
- `path` is always relative to the selected Desktop. `path` is never a host
  path, absolute path, symlink target, or provider locator.
- The legacy home link `?path=<desktop-id>[/relative]` is accepted as a
  compatibility input: if the first segment names a configured Desktop, it is
  lifted into `desktop` and the rest becomes `path`. New callers should emit
  `desktop` explicitly.
- The active Desktop is remembered locally, but the URL remains authoritative
  when present.

The same contract is suitable for `home.myc` and `m.fpl.dev`; this workstream
does not edit those worktrees.

## Host API

All calls are relative to the current origin and carry `desktop`:

| Call | Method | Authority | Purpose |
|---|---|---|---|
| `/api/vfs/desktops` | GET | host Desktop catalog | sidebar |
| `/api/vfs/list?path=` | GET | `soil:vfs` | immediate children, kinds, sizes, times |
| `/api/vfs/read?path=` | GET | `soil:vfs` | UTF-8 text preview |
| `/api/vfs/raw?path=` | GET/HEAD | `soil:vfs` | authenticated artifact delivery: `content_id` verification, private ETag/cache, range, inline PNG/JPEG/GIF/WebP/PDF, attachment fallback |
| `/api/vfs/write?path=` | PUT | `soil:vfs-mut` | upload / create file |
| `/api/vfs/mkdir?path=` | POST | `soil:vfs-mut` | create folder |
| `/api/vfs/rename?from=&to=` | POST | `soil:vfs-mut` | rename one file |
| `/api/vfs/copy?from=&to=&policy=` | POST | `soil:vfs-mut` | copy one file under `fail` or `keep-both` |
| `/api/vfs/batch` | POST JSON | `soil:vfs-mut` | idempotent move/copy/mkdir plan with a durable `.files-audit/<id>.json` receipt |

`/api/vfs/list` collapses the native prefix query into immediate children in the
host adapter. Explicit empty folders are included; directories sort first. The
page does not build a second index.

Artifact delivery reuses the same namespace metadata and the canonical
`fungos-vfs` byte read. A caller may name `path`, `content_id`, or both; both
must agree before bytes are returned. The response is `Cache-Control:
private, max-age=0, must-revalidate`, carries a content-id `ETag` and
`Accept-Ranges: bytes`, supports one `Range`, and returns `304` for a matching
`If-None-Match`. Only byte-verified PNG/JPEG/GIF/WebP/PDF are inline; everything
else is an attachment. The location and transcript scope are checked before any
file existence lookup.

## Model files

The browser recognizes `step`, `stp`, `iges`, `igs`, `brep`, `stl`, `obj`,
`glb`, `gltf`, `3mf`, `ply`, `sc`, `solidcraft`, `dxf` and `svg`. A model file
gets a CAD
icon, a double-click/Enter/context-menu `Open in Model Viewer` action, and a
preview card. A cached thumbnail is shown only when the VFS contains the
sidecar `<file>.thumb.png` (or `<file>.thumbnail.png`); otherwise the card says
no cached thumbnail exists. It never paints placeholder geometry. DXF/SVG are
drawing launches: the viewer renders the authorized vector source in a 2D
sheet, not a fake 3D mesh.

The viewer launch contract is:

```text
https://viewer.myc/?file=<desktop-relative-path>&object=<content-id>&version=<version>&desktop=<desktop>
```

The viewer must resolve only the scoped VFS object, enforce the same Desktop
and identity/ACL, and never accept a host path, arbitrary URL, or client
credential from Files. `viewer.myc` is a native service discovery/lease
requirement; Files does not create a route or proxy. If the service is not
installed, the action opens the service URL and the user sees the real
unavailable result; no fake geometry is rendered.

## Real actions and deliberate gaps

Implemented: browse, breadcrumb, search within the open folder, sort, list/grid,
single and checkbox multi-selection, keyboard navigation, Scribe
`transcript.json` rich preview with speaker/time turns and an explicit
open-in-Scribe link, multi-file and
recursive directory upload with per-file progress/error/retry, new folder, file
rename, single and bulk file move/copy with an explicit `fail` or `keep-both`
policy, a deterministic natural-language organization preview with approve/apply,
move undo, text/image preview, download, and Desktop switching.

The batch endpoint writes a durable `fungos.files.audit.v1` receipt to
`.files-audit/<id>.json` inside the selected Desktop. Repeating the same batch
id returns that receipt instead of applying the operations again. The UI hides
the receipt folder. Copy has no undo because undoing a copy would require a
delete; move can be undone by the reverse batch.

Not implemented because the current host semantics do not support them:

- **Sharing / public links** — no share record or public-link authority.
- **Version history UI** — the VFS keeps versions, but the web surface has no
  history endpoint; this would be a separate read contract.
- **Trash / restore** — `soil:vfs-mut.remove` unlinks and retains history; there
  is no trash object or restore operation.
- **Folder rename / move / copy / download** — `soil:vfs-mut.rename` is file-only
  and folder download is not a VFS operation. The UI shows no fake buttons.
- **Replace on bulk transfer** — `fail` and `keep-both` are deliberate; replace
  is not offered, so a bulk action cannot silently overwrite.
- **Recursive search** — search filters the open folder. `soil:index` is the
  proper contract for a recursive index and is not granted to this static
  surface. Scribe search provides transcript full-text/semantic retrieval;
  a global Files `/api/vfs/search` belongs to the Loam host owner.
- **Cross-user authorization** — artifact delivery requires the frontdoor's
  verified mesh certificate header (`x-mycelium-cert-sha256`), and transcript
  artifacts (`artifacts/transcripts/...`) stay on MCP because their manifest
  principal cannot be evaluated here. The selected VFS location/Desktop remains
  the namespace boundary. Do not expose this surface publicly.
- **Thumbnail generation** — images use the original `raw` bytes as thumbnails;
  there is no thumbnail service.

The page never offers a public link, never exposes a host path, and does not
render remove/trash controls. The selected Desktop is the host ACL boundary;
escape paths (`../`) are rejected by the host before the page sees a result.
