# OpenDoc VFS host patch

Upstream: `CasualOffice/opendoc` at `106345bc5d5f2ac370d2ad4eafa360400911b759`
(Apache-2.0). These three files are the only host changes applied before the
upstream `webapp/build.sh`; they replace the same paths under `webapp/src/`.

- `editor_file_open.mjs`: default to `/api/vfs/raw?path=...`, record the VFS
  entry version opened by this tab.
- `editor_save.mjs`: make the save/export path await the host transport.
- `save_formats.mjs`: write through `/api/vfs/write?expected_version=...`;
  a stale tab must receive 409 rather than overwrite newer work.

The patch intentionally keeps the upstream editor, renderer and DOCX engine.
It is not a fork or a second editor. The VFS API is the existing Loam host
surface; there is no client S3 credential or second object store.
