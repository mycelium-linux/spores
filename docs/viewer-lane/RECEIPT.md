# Transmog DFM viewer — execution receipt (progressive tagged LOD)

**Date:** 2026-11-30  
**Scope:** internal viewer lane, now deployed per-node. No public route, public
hosting, customer geometry, new agents, paid compute or duplicate renderer.

## Canonical linkage

- Transmog task: **`transmog-yjbh`** (note + metadata updated).
- Canonical Spore projection noted there: `spores-rakz` under `spores-7p92`;
  those ids are **not resolvable in the local Marbles book**. No duplicate task
  or epic was created.
- Spore worktree: `~/src/spores/.worktrees/transmog-viewer`, branch
  `pi/transmog-viewer`, commit **`d6cf230`**, PR
  https://github.com/ajmwagar/spores/pull/1.
- Tessellator/server worktree: `~/src/fpl/transmog/.worktrees/mesh-lod`, branch
  `pi/mesh-lod`, commit **`31041f2f`**, PR (ready for review)
  https://github.com/FuturePresentLabs/transmog/pull/38.
- Actual article source audited: Transmog `web/spores/dfm` at `e61f4a88`
  (`flow.json`: “Part flow — Article demo”; history `6c1204aa`, `3667f209`).

## What changed

The Spore page is now a progressive viewer over the **existing** tagged OCCT
tessellator, not a second renderer.

| Surface | Implementation |
|---|---|
| `/api/mesh` | Returns `face_of_triangle`, `source_sha256`, `source_kind`, `tessellator_version` from the same `StepModel::tessellate_tagged` pass used for DFM. |
| Budgets | `max_triangles` refuses over-budget tessellation instead of truncating; client cap 1.5M triangles, 48 MB cache, 15 s abort. |
| LOD | Base cached coarse frame; Auto/High request scale-aware chordal deflection after first paint. Cache key includes source digest + deflection + tessellator version; stale requests abort. |
| Mapping | Viewer welds without dropping/reordering triangles, then rebuilds exact-face and mesh-patch highlights from the **new** `face_of_triangle`/`assign` map. Face 3 highlight was verified at 544 triangles on the High LOD, not the coarse 198. |
| Normals | Per **exact B-rep face**, not an angle-cluster heuristic; this removed the cylinder streaks a 35°/60° cluster produced. Edge overlay uses a 60° crease threshold. |
| Visual | Stable steel material, environment lighting, antialiasing, polygon-offset overlays, edge overlay, fit/pan/reset controls, responsive layout, crisp DOM labels, no pulsing animation. |
| States | Loading / refine progress / cached / base-resolution / explicit error; mesh inputs say “base resolution only (no CAD subdivision)”. |
| Files | `?file=<scoped VFS path>&version=<n>&desktop=<id>` reads same-origin `/api/vfs/read`; actual `files.myc` VFS file `personal/transmog-viewer/liftpin.json` v1 was tested. Contract in `FILES-LAUNCH.md`. |

The old article demo still replaces its base geometry without consuming
`face_of_triangle`; that limitation is documented in the Transmog README. The
Spore viewer consumes the tags.

## Evidence

All screenshots are under `docs/viewer-lane/evidence/`; metrics are in
[`metrics.json`](metrics.json) and [`METRICS.md`](METRICS.md).

| Screenshot | Shows |
|---|---|
| `sample-step-1-base.png` | 1,292-triangle cached frame |
| `sample-step-1-auto.png` | 4,632 triangles, same camera |
| `sample-step-1-high.png` | 15,726 triangles, same camera |
| `sample-step-1-face3-highlight.png` | actual Face 3, 544 triangles after High refine |
| `sample-step-2-auto.png` | 96-face larger fixture, 3,888 triangles |
| `liftpin-mesh-highlight.png` | real mesh patch 4, explicit no-CAD-subdivision note |
| `brep-labels-only.png` | existing `exact B-rep face(s) 18, 19, 23` labels, no fabricated highlight |
| `files-open-liftpin.png` | actual Files VFS file, version 1 |

Measured on **Avery’s MacBook Neo** (Apple A18 Pro, 8 GB), Chrome for Testing
158.0.8127.18, headless hardware GPU, 1600×1000:

| Scene/quality | Coarse → refined | First frame | Refine | FPS | JS heap |
|---|---|---:|---:|---:|---:|
| sample-step-1 Auto | 1,292 → 4,632 | 143 ms | 39 ms | 59.5 | 10.7 MB |
| sample-step-1 High | 1,292 → 15,726 | 191 ms | 93 ms | 58.5 | 10.1 MB |
| sample-step-2 Auto | 2,170 → 3,888 | 168 ms | 49 ms | 60.0 | 8.0 MB |
| liftpin Base | 2,396 | 128 ms | — | — | — |
| Files VFS Base | 2,396 | 212 ms | — | 60.0 | 6.3 MB |

First usable view < 2 s and ~60 fps orbit were met for these small local samples.
No claim is made for low-end GPUs, huge assemblies, release server timings, or
models over 1.5M triangles.

## Verification run

```sh
cargo test -p transmog-pipeline display::tests          # 2 passed
cargo check -p transmog-cli                             # ok
cd tools/converter-api && cargo check                   # ok
./docs/viewer-lane/verify.sh                            # passed
loam plugin pack spores/dfm-report                      # digest `54f436b6…`
```

`verify.sh` checks the tagged payload, the budget refusal, exact Face 3 highlight,
the labels-only B-rep payload, and a real Files VFS open.

## Files / Spores handoff

- The existing office lane (`loamd` 48906, dirty `office-spores` worktree) was
  inspected only; no files, sockets, routes or processes were changed.
- Dispatches `173ebac3` / `df67754a` were not present in locally readable
  records; no duplicate agent/session was started.
- Files owner must add the “Open in viewer” action and, for CAD, a scoped
  `(file,version)` streaming conversion. This lane only proves the VFS scene
  path; it does not claim a Files STEP conversion yet.

## Route / deployment

- The reviewed package is deployed per-node on Studio and Neo as `viewer.myc`;
  see `DEPLOY.md` and `docs/native-spore-delivery.md`.
- Studio: node `2fd5bf85…`, lease `service/.../application/viewer`, Loam
  `127.0.0.1:8799`, client-cert required. Neo: node `3b993f12…`, LaunchAgent
  `dev.fpl.viewer-loam`, lease and client-cert required.
- Both nodes render actual scoped VFS STEP/mesh scenes through Files; missing
  conversion is a typed refusal.
- No public `viewer.fpl.dev`, public ingress or arbitrary proxy was created.
- Shared native discovery/derived route remains blocked by the pre-existing
  duplicate `web -> x` alias (Studio) and a scan stall (Neo); the canonical
  platform gate `mycelium-xw9s` remains open.
- Angular deflection remains fixed by the current OCCT tagged path (0.5 rad);
  this work varies chordal deflection and triangle budgets only.
