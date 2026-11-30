# Office VFS Spore hosts

Static Spore surfaces that wrap pinned upstream office UIs over the existing
fungOS VFS web API. These manifests are the source for the live Neo/Studio
`docs.myc`, `sheets.myc` and `docs-legacy.myc` deployment; upstream WASM/static
assets are fetched/built, not committed here.

## Pins

- OpenDoc (`docs`): https://github.com/CasualOffice/opendoc at
  `106345bc5d5f2ac370d2ad4eafa360400911b759` (Apache-2.0). The live package is
  the prebuilt editor plus the three VFS host patches in `docs/patches/`.
- IronCalc (`sheets`): `@ironcalc/workbook@0.9.1` and
  `@ironcalc/wasm-xlsx@0.9.1` (MIT OR Apache-2.0; source tag `v0.9.1`, commit
  `eb9ca75bd99160c17902359d2d87225c4571c468`). The host shell supplies only the
  VFS file selector/save strip around the upstream React workbook.

## Scoped VFS

- `docs/spore.toml`: `[web] vfs_root = "office/docs"`, `soil:vfs` + `soil:vfs-mut`.
- `sheets/spore.toml`: `[web] vfs_root = "office/sheets"`, `soil:vfs` + `soil:vfs-mut`.

Both are served by a loopback `loamd` static surface. No public ingress and no
second document store.

## OpenDoc VFS patches

The upstream OpenDoc host contract does not accept host-supplied DOCX bytes and
its save event carries only a byte count. The patches add:

1. `?vfs=<path>` startup reads `/api/vfs/raw` and records the opened version.
2. Save writes `/api/vfs/write?expected_version=...`; a stale version returns
   409 and is shown as `Save failed`.
3. Save awaits the VFS transport instead of downloading.

## IronCalc host

`sheets/host` is a Vite/React host around the upstream workbook widget. Build:

```sh
cd sheets/host
npm ci   # when a lockfile is added; otherwise npm install
npm run build
```

`Model.fromXlsx` / `Model.toXlsx` do format I/O in the browser; VFS versions fence
the XLSX writes.

## Not claimed

No per-user ACL/SSO and no automatic shared-Desktop sync. Those are separate
identity/sync gates.
