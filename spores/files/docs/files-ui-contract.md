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
| `/api/vfs/raw?path=` | GET | `soil:vfs` | download and image preview |
| `/api/vfs/write?path=` | PUT | `soil:vfs-mut` | upload / create file |
| `/api/vfs/mkdir?path=` | POST | `soil:vfs-mut` | create folder |
| `/api/vfs/rename?from=&to=` | POST | `soil:vfs-mut` | rename or move a file |

`/api/vfs/list` collapses the native prefix query into immediate children in the
host adapter. Explicit empty folders are included; directories sort first. The
page does not build a second index.

## Real actions and deliberate gaps

Implemented: browse, breadcrumb, search within the open folder, sort, list/grid,
selection, keyboard navigation, upload with progress, new folder, file rename,
file move, text/image preview, download, and Desktop switching.

Not implemented because the current host semantics do not support them:

- **Sharing / public links** — no share record or public-link authority.
- **Version history UI** — the VFS keeps versions, but the web surface has no
  history endpoint; this would be a separate read contract.
- **Trash / restore** — `soil:vfs-mut.remove` unlinks and retains history; there
  is no trash object or restore operation.
- **Folder rename / move / download** — `soil:vfs-mut.rename` is file-only and
  folder download is not a VFS operation. The UI shows no fake buttons.
- **Recursive search** — search filters the open folder. `soil:index` is the
  proper contract for a recursive index and is not granted here.
- **Thumbnail generation** — images use the original `raw` bytes as thumbnails;
  there is no thumbnail service.

The page never offers a public link, never exposes a host path, and does not
render remove/trash controls. The selected Desktop is the host ACL boundary;
escape paths (`../`) are rejected by the host before the page sees a result.
