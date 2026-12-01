# Metal CNC/DFM/CAM demo

Status: **implemented as a direct private viewer entry, not a Files
"Manufacture" action**.

```text
https://viewer.myc/?demo=metal
```

Deep links: `?demo=metal`, `?demo=two-bore`, `?demo=liftpin`. The route is behind the existing `viewer.myc` mTLS frontdoor. It adds no public
ingress, proxy, certificate, permission, or trust change.

## Pinned source and evidence

| Item | Value |
|---|---|
| Source | NIST Additive Manufacturing Test Artifact STEP, Al6061 machining study |
| SHA-256 | `74e88ac8e49031a8708bf201447b9a2f68223afae807d38614b9938cc967f97e` |
| Provenance | U.S. Government work, public domain (17 U.S.C. 105), NIST acknowledgement requested |
| CAD | OCCT tagged B-rep tessellation, 0.02 mm deflection, 5,184 triangles, 271 faces |
| Features | 52 recognised by Transmog from exact B-rep faces |
| DFM | 49 deterministic machining findings; 14 blocking, 34 warnings, 1 note |
| Machine / material | Taig 5023DSLS / Al6061 |
| Setups | 3 proposed from access directions: `+Z`, `−X+Y`, `+Y` |
| Stock | 101 × 101 × 18 mm envelope from the quote, +0.5 mm per side |
| WCS | not supplied; no WCS drawn |
| Simulation / NC | not supplied; no simulation or G-code claimed |

The upstream command path was:

```sh
transmog patches models/nist/nist-test-artifact-truth.step --detail 0 --tree
transmog dfm --json models/nist/nist-test-artifact-truth.step
transmog quote --machine taig --json models/nist/nist-test-artifact-truth.step
```

The viewer scene is generated from the same STEP with
`tessellate_tagged(0.02)` so every highlight uses the B-rep face ordinals named
by `dfm.geometry.face_ids`. Nothing is inferred from a thumbnail or a render.

## UI contract

* Evidence chips say **CAD**, **Features**, **DFM**, **Setups**, **WCS**, and
  **Sim / NC** explicitly.
* Finding selection highlights the exact tagged faces and shows the upstream
  measured/limit/basis text.
* Stock is a toggleable wireframe envelope, labelled from the quote. It is not a
  purchased blank or fixture.
* Setup buttons draw a tool-approach arrow and an orientation ring from the
  quote's `setups[].direction`. Text states the setups are a lower bound, not a
  released process plan.
* `WCS` is marked absent and no axes are drawn. `Sim / NC` is marked not
  supplied, so the demo cannot be mistaken for a verified toolpath or post.

## Parts picker

The picker is part of this viewer, not a new app. `Demo parts` in the header opens
a searchable gallery of the published set. Search matches part, material,
process, machine, source kind, complexity and verdict. Cards show only verified
counts, and the selected card is marked `Current`.

Selection navigates to `?demo=<id>`, so every card is a deep link. The full page
load is the atomic swap: geometry, DFM findings/anchors, stock envelope, setup
directions and operation receipt all come from the selected scene. There is no
cross-part state retained.

| id | Part | Study | Features | Setups / ops | Findings | Character |
|---|---|---|---|---|---|---|
| `metal` | NIST test artifact | Al6061 CNC | 52 | 3 / 46 | 49 (14 blockers) | complex, blocked |
| `two-bore` | Two-bore plate | Al6061 CNC | 2 | 1 / 2 | 1 note | simple, makeable |
| `liftpin` | Lift pin | Al6061 CNC | 2 | 1 / 1 | 6 (4 warnings) | medium, makeable |

The two-bore scene is the Quotron SDK STEP fixture (`ee3e309a…afc8`, Tormach
1100MX). The lift-pin scene is the P0024 OBJ benchmark (`1dfb2277…5087`, Taig
5023DSLS); only its non-standard-hole finding has a direct recognised-patch
anchor. Thumbnails are 480 × 300 PNGs captured from the same live viewer with
`&thumb=1` and cropped around actual rendered geometry. No stock imagery or
placeholder art is used.

## Verification

Playwright Chromium, 1600 × 1000, actual private route:

* zero console/page errors across `metal`, `two-bore`, `liftpin`, and back to `metal`;
* each selection changed URL, title, finding count, setup count, stock and receipt;
* all three thumbnails loaded from the actual scene renders;
* setup 2 selection updated the overlay and reports 8 operations;
* a finding selection highlighted the anchored faces;
* mobile 390 × 844 picker opened full-screen, listed 3 cards, and selected lift pin;
* invalid `?demo=nope` produced an explicit `Unknown demo part` error;
* screenshots are kept in the deployment receipt state directory.

No machine execution, no NC output, no public ingress, no new credential.

## Studio deployment (2026-12-01)

Installed into `~/.mycelium/spores` as `dev.fungos.dfm` 0.2.2, package digest
`fb0b17db2e79543da86b725107b4b231bbeb3c05d68c8b5d8e954aea0ccf0b50`
(generation `d252f2cb7f5f626391ddb9ccf7d904813febf21a3211b107746a820b72b486b9`).

Verified from the Studio host:

* no client certificate: `403`;
* Playwright Chromium with the existing operator client identity:
  `?demo=metal` -> `200`, 49 findings / 3 setups / 46 ops;
  `?demo=two-bore` -> 1 finding / 1 setup / 2 ops;
  `?demo=liftpin` -> 6 findings / 1 setup / 1 op;
  return to `?demo=metal` -> 49 findings / 3 setups / 46 ops;
  zero console/page errors;
* all three picker thumbnails loaded from the actual private route;
* same-host fallback `http://viewer.myc:8799/?demo=metal` remains available as a
  labeled private fallback.

The Files “Manufacture” action was not added: an arbitrary STEP has no upstream
DFM/setup evidence in that flow, and inventing a demo handle for any model would
be a false action. The direct private `?demo=metal` entry is the fallback.
