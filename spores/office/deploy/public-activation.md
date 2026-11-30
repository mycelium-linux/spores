# Public activation gate: docs.fpl.dev / sheets.fpl.dev

Status: **blocked**. Prepare only; no public route is claimed or applied.

## Current evidence (2026-11-30)

- `docs.myc` and `sheets.myc` answer 200 from the private Neo Canary Loam host
  (127.0.0.1:48906). `docs-legacy.myc` remains on docs-serve (127.0.0.1:48903).
- Public `docs.fpl.dev`, `sheets.fpl.dev`, `drive.fpl.dev` answer Cloudflare /
  Palisade `404 route not found`. No public route exists yet.
- The VFS drive authenticated-storage contract is not live: Files PR #234
  (`pi/files-oidc-acl-canary`) is open, and its positive real-OIDC test is
  blocked by the absence of an already-authorized test identity token.
- Docs/Sheets have no per-user web session or ACL. Version-fenced saves are
  implemented, but there is no cross-user denial test.
- `docs.fpl.dev` is separately allocated to `FuturePresentLabs/wiki-public` in
  `fpl/shared-infra/projects/wiki/docs`; `public_partition_verified=false`.
  The Wiki owner must explicitly release or move that hostname before Docs can
  claim it. Do not silently overwrite it.

## Required order

1. Drive authenticated storage contract verified (dispatch
   `a97e1af2-8e31-418a-85c9-d77a228a1ef7` / `wa-file-acl-share` / PR #234),
   with real FPL SSO and cross-user denial.
2. Same FPL SSO identity accepted by Palisade vouch for Docs and Sheets.
3. Server-side VFS/S3 scope per user/group on every read/write/list, default
   deny, CSRF/session protection, stale-version fences, no client S3 creds,
   no Basic-auth fallback, no anonymous data.
4. Durable service ownership (launchd here; no `nohup`) and pinned package
   provenance.
5. Named `docs.fpl.dev` / `sheets.fpl.dev` routes only after 1–4, with normal
   DNS/TLS and rollback. Preserve `.myc` and legacy routes.

## Acceptance to run

- Studio and Neo authorized FPL SSO, plus anonymous and cross-user denial.
- Open/edit/save/reopen real DOCX and XLSX from Drive storage.
- Formula recalculation and a stale write returning 409.
- Drive open-with links preserve object identity/version.
- No CRDT/realtime claim unless the separate collaboration gate proves it.

## Rollback

Remove the Palisade routes to the previous state and keep the private `.myc`
routes. On Neo, `launchctl bootout gui/$(id -u)/dev.fpl.office-loam` and
`.../dev.fpl.office-docs-serve`; restore the pre-change PIDs/binaries from the
deployment receipt. The generated package lives under
`~/.mycelium-lanes/canary/office-spores`; preserve the pre-change directory.
