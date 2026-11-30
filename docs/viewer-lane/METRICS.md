# Viewer quality and tessellation measurements

**Measured 2026-11-30 on Avery’s MacBook Neo** (`Mac17,5`, Apple A18 Pro, 8 GB),
macOS 26, Google Chrome for Testing 158.0.8127.18, `headless=new` with the
hardware GPU (no SwiftShader flags). Viewport 1600×1000; the viewer stage is
1240×1000 after the 360 px findings/face sidebar. The server is a **debug**
build on loopback.

The machine-readable record is [`metrics.json`](metrics.json). Screenshots are
in [`evidence/`](evidence/).

## Method

- **First frame** — `performance.now()` from module boot through the first
  `renderer.render()` of the cached coarse payload. The coarse scene is fetched
  from the Spore, not generated in the browser.
- **Refine** — `fetch /api/mesh` with a scale-aware deflection, then weld,
  face-grouped normals, buffer upload and the first render of the new LOD;
  local loopback only.
- **FPS** — 120 `requestAnimationFrame` intervals after the page settles. The
  image is not synthetic; ~60 fps is the display cadence on this machine.
- **Memory** — `performance.memory.usedJSHeapSize` only. GPU/driver memory is
  not exposed by the browser and is not claimed.
- **Same camera** — all Base/Auto/High captures use the same fixed yaw, pitch
  and fit distance. Only the LOD changes.

## Results

| Scene | Quality | Coarse tris | Refined tris | Deflection | First frame | Refine | Frame avg / p95 | FPS | JS heap | Edge segments |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| sample-step-1 (curved/filleted) | Base | 1,292 | — | — | 202 ms | — | — | — | — | 506 |
| sample-step-1 | Auto | 1,292 | 4,632 | 0.01294 mm | 143 ms | 39 ms | 16.8 / 18.5 ms | 59.5 | 10.7 MB | 971 |
| sample-step-1 | High | 1,292 | 15,726 | 0.005 mm | 191 ms | 93 ms | 17.1 / 18.5 ms | 58.5 | 10.1 MB | 1,557 |
| sample-step-2 (larger fixture) | Auto | 2,170 | 3,888 | 0.05021 mm | 168 ms | 49 ms | 16.7 / 18.5 ms | 60.0 | 8.0 MB | 1,485 |
| liftpin (mesh input) | Base | 2,396 | — | — | 128 ms | — | — | — | — | 372 |
| Files VFS `personal/transmog-viewer/liftpin.json` v1 | Base | 2,396 | — | — | 212 ms | — | 16.7 / 18.1 ms | 60.0 | 6.3 MB | 372 |

**Provisional goals:** first usable view < 2 s for these small cached local
models — **met** (128–212 ms); ~60 fps orbit — **met on this machine** for these
scenes. High LOD remains ~59 fps. No claim is made for low-end GPUs, huge
assemblies, or models above the 1.5M-triangle client budget.

## Server-side tessellation (debug build, warm loopback)

| Part | Deflection | Triangles | Response | Wall time |
|---|---:|---:|---:|---:|
| sample-step-1 | 0.05 mm | 1,882 | 112,007 B | 58 ms |
| sample-step-1 | 0.01 mm | 5,832 | 316,780 B | 114 ms |
| sample-step-1 | 0.005 mm | 15,726 | 774,425 B | 239 ms |
| sample-step-2 | 0.05 mm | 3,902 | 268,388 B | 173 ms |
| sample-step-2 | 0.01 mm | 9,890 | 620,046 B | 256 ms |
| sample-step-2 | 0.005 mm | 15,266 | 936,275 B | 336 ms |

These are `cargo build` debug numbers; a release binary is expected to be
faster, but no release claim is made here.

## What the screenshots show

- `sample-step-1-base.png`, `-auto.png`, `-high.png` — same camera, 1,292 /
  4,632 / 15,726 triangles. The auto/high frames keep the same face ids and
  edge overlay; the coarse silhouette faceting is reduced at finer LOD.
- `sample-step-1-face3-highlight.png` — Face 3 selected after High refinement.
  The highlight is built from `face_of_triangle` (544 triangles at this LOD),
  not from a hand-written face list.
- `sample-step-2-auto.png` — a 96-face, larger fixture; camera fit now centers
  the tall part instead of clipping it.
- `liftpin-mesh-highlight.png` — real mesh `assign` patch 4 highlighted on the
  lift pin. The UI explicitly says mesh inputs do not gain CAD subdivision.
- `brep-labels-only.png` — the existing twist-latch exact B-rep labels,
  `exact B-rep face(s) 18, 19, 23`, remain labels-only because that payload has
  no triangle→face map.
- `files-open-liftpin.png` — loaded from the actual Files/Loam VFS, version 1,
  with the source recorded in the footer.

## Limitations

1. One Apple A18 Pro machine, one headless Chrome build; not a device matrix.
2. JS heap is not GPU memory; no native WebGL memory profiler was used.
3. Debug server timings; release timings are not claimed.
4. Sample models top out at ~16k triangles. The client refuses >1.5M triangles.
5. The native Wry window was launched and rendered, but macOS Screen Recording
   denied a fresh window capture. Browser screenshots are the visual receipts.
6. Angular deflection is fixed by the current OCCT tagged-meshing path at 0.5
   rad; this work varies chordal deflection and bounds triangles. Angular
   control is **not** claimed.
