# dfm-report

A Spore that shows DFM findings over the model they are about:

* `module.wasm` — a real wgpu 29 render pass on `wasm32-wasip2`. It imports
  standard `wasi:webgpu` plus `soil:canvas-gpu`, draws the mesh into a texture and
  presents it. No window, no swapchain, no native handle: the host owns those, and
  `launch.surfaces` decides which kind of surface the frame lands on.
* `ui/report.lua` — the findings as a Lua projection, and the `dfm.note` /
  `dfm.open_native` intents.

Both read the same `model/data.json`, so the list and the render cannot disagree
about what is flagged. Nothing here re-derives a DFM result.

## Surfaces

`launch.surfaces = ["canvas", "native", "web"]` is three *sources* of the same
Canvas surface, not three programs. `native` means the host owns a real platform
window (macOS/Linux/appliance) and the Spore still receives nothing but a texture
extent and a `present` call — so there is no second binary to build, ship, or
spawn for a native window, and no reason for one.

## The scene file

`model/data.json` is produced outside the Spore:

```sh
# 1. segment the mesh; this records per-triangle patch assignment
cargo run -q -p transmog-cli --release --bin transmog -- patches part.step

# 2. run DFM and keep the JSON contract
cargo run -q -p transmog-cli --release --bin transmog -- dfm part.step --json > /tmp/dfm.json

# 3. join them into the scene the Spore and the viewer both read
python3 scripts/build-dfm-spore.py patches.json /tmp/dfm.json model/data.json
```

A finding gets a 3D marker only when its rule maps onto recognised geometry.
Everything else is listed and marked `—` in the pin column: a finding is never
dropped and never given an invented anchor.

## Build the 3D module

```sh
cd guest
CARGO_TARGET_DIR=/tmp/dfm-guest-target cargo build --target wasm32-wasip2 --release
cp /tmp/dfm-guest-target/wasm32-wasip2/release/dfm_report_guest.wasm ../module.wasm
```

Building outside the Spore keeps `target/` out of the package; an earlier build
inside it produced a 149 MB Spore instead of a 500 KB one.

## Check the render without a window

The frame is presented to Canvas, so the way to look at it in CI is the `frame`
surface of `soil`, which writes the presented frame back out:

```sh
soil spore run . --surface frame --frame /tmp/dfm.png --size 1280x900
```

A `.png` path gets a PNG; a `.bgr` path gets raw 24-bit BGR, top-down. That is how
the shading was verified.

The scene is baked in at build time. A guest has no filesystem unless it imports
`soil:vfs`, and the canvas runner links only `wasi:webgpu` and `soil:canvas-gpu`.
Reading the scene at runtime is a separate grant and a separate change.

## Build the module

```sh
cargo build --manifest-path spores/dfm-report/Cargo.toml \
  --target wasm32-wasip2 --release
cp spores/dfm-report/target/wasm32-wasip2/release/dfm_report_spore.wasm module.wasm
cargo run -q -p soil-spore --bin soil-spore -- lock spores/dfm-report
cargo run -q -p soil-spore --bin soil-spore -- check spores/dfm-report
```

`check` reports `ok dev.fungos.dfm 0.1.0 9 files <digest>`.

## What is deliberately absent

The module imports nothing. The Spore has no filesystem, no network, and no say
in the renderer: `soil:vfs` read access to the bundled scene is the only grant,
and the 3D surface is opened by intent (`dfm.open_native`), not drawn by the UI.

## Web/anycast surface

The same package declares a `web` surface at `web/index.html` and an anycast
claim named `viewer` (kind `viewer`, `ttl_secs = 240`). Loam serves it from the
installed package and publishes the lease; the Mycelium frontdoor is the only
TLS/identity boundary. Its declared `[web] vfs_root = "transmog-viewer"` bounds
the browser's `/api/vfs/read` calls to one directory, so a Files launch can pass
a Desktop-relative path only inside that root.

A Files launch is `?file=<desktop-relative-path>&version=<n>&desktop=<id>`.
A `.json` scene is read directly. A STEP/mesh source is rendered only from an
authorized companion `<source>.scene.json` produced from that source; if the
companion is absent the viewer refuses with a typed error rather than inventing
geometry. The frontdoor route must require a verified client certificate; the
loopback Loam listener is never exposed directly.

## Arbitrary scoped VFS models and embed

`web/index.html` imports arbitrary authorized Desktop files from the same-origin
VFS API. STEP/IGES uses the vendored OCCT importer WASM; STL uses a bounded
binary/ASCII parser; DXF/SVG render as 2D sheets. No sidecar or fixed demo file
is required. The exact VFS version is checked before bytes are read, and a stale
handle is refused.

`?file=<desktop-relative>&version=<n>&desktop=<id>` is the Files launch.
`&embed=1` enables the ERP/RFQ frame contract with an explicit parent-origin
allowlist and `viewer:ready`/`viewer:error` postMessage. See
`docs/viewer-lane/EMBED-CONTRACT.md`.

## Pinned metal demo and parts picker

`web/demo/parts.json` is the published set. The picker is part of the same
viewer, not a second app: `/?demo=metal` keeps the existing NIST scene, and
`/?demo=two-bore` and `/?demo=liftpin` select the other verified parts. The
picker searches the manifest and navigates with `?demo=<id>`, so every choice is
a deep link; the full page reload is the atomic swap between geometry, DFM,
stock, setups, and operation receipt.

Published parts:

| id | Part | Study | Features | Setups / ops | Findings | Status |
|---|---|---|---|---|---|---|
| `metal` | NIST test artifact | Al6061 CNC | 52 | 3 / 46 | 49 (14 blockers) | complex, blocked |
| `two-bore` | Two-bore plate | Al6061 CNC | 2 | 1 / 2 | 1 note | simple, makeable |
| `liftpin` | Lift pin | Al6061 CNC | 2 | 1 / 1 | 6 (4 warnings) | medium, makeable |

The NIST scene is built from the NIST Additive Manufacturing Test Artifact STEP,
machined as Al6061 in this study (public domain, SHA-256
`74e88ac8e49031a8708bf201447b9a2f68223afae807d38614b9938cc967f97e`). It carries
a 5,184-triangle OCCT B-rep tessellation with exact `face_of_triangle` tags, 52
recognised features, 49 Transmog DFM findings, 3 proposed setups from
`transmog quote` access directions (`+Z`, `−X+Y`, `+Y`), and the quote's
101 × 101 × 18 mm stock envelope.

The two-bore scene is a Tormach 1100MX / Al6061 study from the Quotron SDK STEP
fixture (`ee3e309a…afc8`). The lift-pin scene is the P0024 OBJ benchmark
(`1dfb2277…5087`) with Taig 5023DSLS / Al6061 evidence; only the
non-standard-hole finding has a direct recognised-patch anchor.

Thumbnails are 480 × 300 PNGs captured from the same live viewer with
`&thumb=1`, cropped around the actual rendered geometry. No stock imagery or
placeholder art is used.

The page distinguishes computed CAD, recognised features, proposed setups,
stock, and absent WCS/simulation/NC evidence. Setup counts are lower bounds, not
released process plans. No WCS is drawn, and no G-code or machine run is claimed.
