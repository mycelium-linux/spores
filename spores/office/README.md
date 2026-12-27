# Office Spores (Docs and Sheets)

These are the two pinned browser products behind the private Neo Canary routes
`docs.myc` and `sheets.myc`, and the candidates for `docs.fpl.dev` /
`sheets.fpl.dev` once the public gates in `deploy/public-activation.md` pass.

They are **web surfaces on existing Loam/VFS adapters**, not a new editor,
renderer, document store, or spreadsheet engine.

| Spore | Upstream | Pinned version |
|---|---|---|
| `docs` (`dev.fpl.opendoc-vfs`) | [CasualOffice/opendoc](https://github.com/CasualOffice/opendoc) | commit `106345bc5d5f2ac370d2ad4eafa360400911b759` |
| `sheets` (`dev.fpl.ironcalc-vfs`) | [IronCalc](https://github.com/ironcalc/IronCalc) | `@ironcalc/workbook@0.9.1` + `@ironcalc/wasm-xlsx@0.9.1` |

Both packages keep their `spore.toml` and licenses in-tree. The upstream source
and compiled WASM are fetched/built, not committed.

## Build

```sh
./build.sh --check     # fetch pinned sources and prove the host patches apply
./build.sh             # build both packages into ./docs/web and ./sheets/web
```

Requirements: `git`, `python3`, `node`/`npm`, Rust + `wasm-pack` and the pinned
`wasm32-unknown-unknown` target for OpenDoc. `build.sh --check` only needs Git.
For a reproducible OpenDoc artifact, use the upstream checkout's pinned
`rust-toolchain.toml` and the upstream `webapp/build.sh`; do not replace the
editor with a different build.

The OpenDoc host patch is limited to three upstream modules:

- `docs/host-patch/editor_file_open.mjs` — open `/api/vfs/raw` and record the
  opened VFS version.
- `docs/host-patch/editor_save.mjs` — await the host save transport.
- `docs/host-patch/save_formats.mjs` — write back through `/api/vfs/write` with
  `expected_version`, so a stale tab loses.

The Sheets host is a small React shell in `sheets/host/`. It opens XLSX through
`/api/vfs/raw`, saves through `/api/vfs/write?expected_version=…`, and renders
the pinned IronCalc component. Vite aliases `@ironcalc/wasm` to
`@ironcalc/wasm-xlsx` so only one IronCalc WASM module ships.

## Packaging

`build.sh` writes:

```text
docs/web/       OpenDoc editor + src/pkg/assets/dict/locales + pinned DOCX samples
sheets/web/     Vite build of the pinned host
```

These directories are ignored. The deployable package is the directory
containing `spore.toml` plus the generated `web/` tree.

## Safety and current limits

- The current `.myc` routes are loopback/private and have no per-user web
  identity. Do not call them public or multi-user.
- `docs.fpl.dev` is separately allocated to the public Wiki static tier
  (`FuturePresentLabs/wiki-public`; `public_partition_verified = false`). It is
  not ours to take by assumption; see `deploy/public-activation.md`.
- Public activation waits for drive.fpl.dev's authenticated storage contract,
  FPL SSO/Palisade vouch, server-side VFS/S3 scope, per-user ACL/default deny,
  CSRF/session protection and stale-version fencing.
- No CRDT or realtime collaboration is claimed. The current save path is
  version-fenced single-writer.
