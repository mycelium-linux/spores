# Transmog DFM viewer lane

The viewer is a Loam Spore web surface over the real Transmog CAD tessellator.
It is not a second renderer: the coarse scene is a cached display tessellation,
and refinement calls the existing `transmog serve` `/api/mesh` endpoint, which
uses the same OCCT tagged tessellator as DFM.

## Files

- `spores/dfm-report/web/index.html` — Three.js viewer.
- `spores/dfm-report/web/parts.json` — part manifest; `web/parts/*.json` are
  coarse scenes, `web/samples/*.stp` are benign sample sources.
- `spores/dfm-report/web/parts/sample-step-1.json` / `sample-step-2.json` —
  real curved/filleted and larger-fixture scenes with `face_of_triangle`.
- `docs/viewer-lane/metrics.json` — measured metrics and hardware/method.
- `docs/viewer-lane/evidence/` — same-camera Base/Auto/High and highlight
  screenshots.
- `docs/viewer-lane/FILES-LAUNCH.md` — Files open-with contract.
- `docs/viewer-lane/verify.sh` — repeatable API + browser checks.

## Deployed run

`viewer.myc` is a native installed Spore with a renewable `viewer` lease and a
frontdoor route that requires a client certificate. See `DEPLOY.md` for the
install/route contract and exact checks.

## Local run

```sh
# from the Transmog worktree with the tagged mesh endpoint
./target/debug/transmog serve --projects /tmp/projects --live /tmp/live \
  --viewer /tmp/dist --spore ~/src/spores/.worktrees/transmog-viewer/spores/dfm-report \
  --port 48913

open 'http://127.0.0.1:48913/spore/?part=sample-step-1&quality=auto'
open 'http://127.0.0.1:48913/spore/?part=sample-step-1&quality=high&face=3'
open 'http://127.0.0.1:48913/spore/?data=./brep-scene.json&select=0'
```

The old loopback viewer at `127.0.0.1:48912` loads the Files VFS handle:

```sh
open 'http://127.0.0.1:48912/?file=liftpin.json&version=1&desktop=personal'
```

## Quality / LOD

- **Base** — cached coarse scene only (1,292 / 2,170 tris in the sample set).
- **Auto** — chordal target proportional to the model bounding-box diagonal
  (`ratio 0.00035`, clamped 0.010–0.250 mm), requested after the first frame.
- **High** — `ratio 0.00012`, clamped 0.005–0.080 mm, on demand.
- Requests are debounced/cancelled, cached by
  `source_sha256 + deflection + tessellator_version`, and capped at 1.5M
  triangles / 48 MB client cache. The first frame never waits for refinement.
- `face_of_triangle` is carried by the server and preserved through the viewer's
  weld. Selection rebuilds its triangle subset from the **new** LOD, so exact
  face labels and mesh patch highlights do not go stale.
- A payload without a triangle map keeps labels only; the viewer says so rather
  than painting a synthetic face. Mesh inputs are explicitly base-resolution.
