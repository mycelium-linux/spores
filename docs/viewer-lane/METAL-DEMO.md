# Metal CNC/DFM/CAM demo

Status: **implemented as a direct private viewer entry, not a Files
"Manufacture" action**.

```text
https://viewer.myc/?demo=metal
```

`/demo=metal` opens the searchable parts picker. Every card is a deep link
(`?demo=<id>`); the full page load is the atomic swap between geometry, DFM,
stock, proposed setup axes, planned operation sequence, and receipt. The route
is behind the existing `viewer.myc` mTLS frontdoor. No public ingress, proxy,
certificate, permission, or trust change is added.

## Published set (2026-12-01)

Three hero parts, then the varied gallery:

| id | Part | Role | Study | Features | Setups / ops | Findings | Character |
|---|---|---|---|---|---|---|---|
| `two-bore` | Two-bore plate | hero | Al6061 CNC | 2 | 1 / 2 | 1 note | clean/simple, makeable |
| `bracket` | Prismatic bracket | hero | Al6061 CNC | 29 | 1 / 6 | 10 (1 blocker, 8 warnings) | complex, blocked |
| `sheet-plate` | Slotted flat plate | hero | Al6061 planar / waterjet contrast | 17 | 1 / 6 | 4 (1 blocker, 2 warnings) | planar, CNC blocked; waterjet contrast only |
| `metal` | NIST test artifact | gallery | Al6061 CNC | 52 | 3 / 46 | 49 (14 blockers) | complex, blocked |
| `liftpin` | Lift pin | gallery | Al6061 CNC | 2 | 1 / 1 | 6 (4 warnings) | medium, makeable |
| `flange` | Six-hole flange | gallery | Al6061 CNC | 23 | 1 / 7 | 7 (6 warnings) | medium, makeable |

The two-bore and NIST scenes are the previously verified pinned scenes. The
bracket, flat-plate and flange scenes are fresh from the live Transmog API on
2026-12-01:

| id | Source | SHA-256 |
|---|---|---|
| `bracket` | `web/static/examples/flow/bracket.step`, Transmog PR #21 `ui/manufacturing-flow@4406b950` | `da8687ed8e9a3049526e8ab7c897cc8b66ac235c574ccd71ceab17206f30c623` |
| `sheet-plate` | `web/static/examples/flow/sheet-plate.step`, same commit | `44c5a89954a44628c1c3f7513815b3fff517234dd29c5cef969fa95f1cf07bdf` |
| `flange` | `web/static/examples/flow/flange.step`, same commit | `2c4121731e661be50b337a34e0e9a551d80601137e764e449fc121e5bb4b1601` |

No customer data. The public demo fixtures are hashed in the scene itself.

## Honesty boundaries

- Findings are linked to exact reconstructed B-rep face ids.
- Setups are proposed tool axes from `transmog quote`; a lower bound, not a
  released process plan. No WCS origin/frame is present.
- `CAM replay` is the engine's swept-volume removal replay where positioned.
  It is partial where profile roughing was not positioned. It is not machine
  simulation, fixture-collision proof, or validated NC.
- NC is absent. No G-code or machine execution occurred.
- Al6061 is a demo study selection, not STEP metadata.
- The flat plate is a planar/waterjet contrast only; no waterjet path, kerf,
  consumable, or machine program was run.

## Verification

Playwright Chromium, 1440 × 1000, actual private route with the existing
operator client identity:

* picker lists 6 cards, 3 marked `HERO`, all 6 thumbnails load;
* search `bracket` -> one card; search `waterjet` -> `Slotted flat plate`;
* every part selected through the actual picker: bracket 10 findings, flat plate
  4, flange 7, two-bore 1, lift pin 6, NIST 49;
* each selection auto-selected its own first finding; no previous rule carried
  over;
* 0 console errors and 0 page errors across all six selections;
* no client certificate -> `403` (unchanged);
* local static fallback: `cd spores/dfm-report/web && python3 -m http.server 8766`
  then `http://127.0.0.1:8766/?demo=metal`.

## Deployment (2026-12-01)

| Item | Value |
|---|---|
| Package | `dev.fungos.dfm` `0.3.0` |
| Package digest | `fd0ca65fb2102f60852ffea628379cc3d51f90e964d28c7860590d6a414d7073` |
| Installed generation | `56a91df4af050b7e27cc5e96b7684e986a0011c57e49a8a4472edfe522be1597` |
| Previous generation | `c9faf31625f4c5e1f58ad81374be28ec26a18c1e1a217cc0223314564b3b17dc` |
| Install root | `~/.mycelium/spores` (Studio) |
| Listener | `loamd` `127.0.0.1:8799`; frontdoor `viewer.myc` mTLS |
| URL | `https://viewer.myc/?demo=metal` |

Rollback:

```sh
loam rollback dev.fungos.dfm --root /Users/ajmwagar/.mycelium/spores
```

The local fallback removes the mTLS ingress, not the captured analyses; the
scene JSON remains the same. It is not a claim that the local browser is the
private `viewer.myc` entry.
