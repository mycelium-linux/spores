# Metal CNC/DFM/CAM demo

Status: **implemented as a direct private viewer entry, not a Files
"Manufacture" action**.

```text
https://viewer.myc/?demo=metal
```

The route is behind the existing `viewer.myc` mTLS frontdoor. It adds no public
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

## Verification

Playwright Chromium, 1600 × 1000, `/?demo=metal`:

* zero page/console errors;
* 49 findings, 3 setup buttons, stock on, evidence chips present;
* setup 2 selection updates the overlay and reports 8 operations;
* a finding selection highlights the anchored faces;
* screenshots: `screenshot-default.png`, `screenshot-setup2.png`,
  `screenshot-finding.png` (kept in the deployment receipt state directory).

No machine execution, no NC output, no public ingress, no new credential.

## Studio deployment (2026-12-01)

Installed into `~/.mycelium/spores` as `dev.fungos.dfm` 0.2.1, package digest
`79c250efba5ae1bd08e5cc9a4bf21ca3579a89d468c2dc873cec3aa59dbd2787`
(generation `a8913acc9f39a11ac4156f605a9d65e37901b3aef5e38591837dca5c93f2d407`).

Verified from the Studio host:

* no client certificate: `403`;
* Playwright Chromium with the existing operator client identity:
  `https://viewer.myc/?demo=metal` -> `200`, title NIST test artifact — Al6061 CNC study, 49 findings, 3 setups, stock on,
  zero console/page errors;
* same-host fallback: `http://viewer.myc:8799/?demo=metal` (Host-routed to the
  loopback Loam listener) -> `200`, same scene, zero errors;
* `https://viewer.myc/demo/nist-metal.json` -> `200`, 373,304 bytes, SHA-256
  `708e3a8e3119751a1415f5994ad304f91d8252cae7cdf641cf1b81bcac9e7561`.

The Files “Manufacture” action was not added: an arbitrary STEP has no upstream
DFM/setup evidence in that flow, and inventing a demo handle for any model would
be a false action. The direct private `?demo=metal` entry is the fallback.
