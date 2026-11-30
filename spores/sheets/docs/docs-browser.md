# Docs browser slice

A bounded browser surface over the existing Sheets/IronCalc model and the
existing fungOS VFS. This is **not** a production deployment and **not** a
second spreadsheet engine.

![Engineering revenue tracker with an embedded sheet](docs-browser.png)

## What exists

- Create/open a document from the left rail.
- Edit a heading and paragraphs in place.
- Insert an editable sheet block. It stores a stable VFS reference such as
  `sheets/<doc-id>/workbook-<id>.json`.
- Formulas are evaluated by `spores/sheets/src/model.rs`, which uses IronCalc
  0.9. The browser receives recomputed values; it does not evaluate formulas.
- Save/reopen both objects through `fungos-vfs`. The document stores the sheet
  reference and the workbook stores the formula inputs and derived values.
- A write carries the VFS content id it was based on. A stale tab receives
  `409 Conflict`; it cannot silently overwrite newer work.

The sample is the engineering program revenue tracker:

| Cell | Input | Value |
|---|---|---:|
| A1 | `2` | 2 |
| A2 | `3` | 3 |
| A3 | `=SUM(A1:A2)` | 5 |

Editing A2 to `8` recalculates A3 to `10`, saves, and survives reload/reopen.

## Run

```sh
cd spores/sheets
CARGO_INCREMENTAL=0 RUSTC_WRAPPER= RUSTFLAGS='-C debuginfo=0' \
  cargo build --bin docs-serve

ROOT=$(mktemp -d /tmp/docs-demo.XXXXXX)
../../target/sheets/debug/docs-serve \
  --vfs "$ROOT/vfs" --cas "$ROOT/cas" \
  --bind 127.0.0.1:8814 --desktop personal --sample
```

Open `http://127.0.0.1:8814/` or use the sample button. The Desktop guard is a
scope header (`X-Fungos-Desktop: personal`), not SSO: existing Files-style web
surfaces have no per-user document ACL. Put the route behind the existing
frontdoor rather than exposing the listener directly.

Suggested route fragment (not deployed; also in `docs-route.json`):

```json
{
  "name": "docs",
  "hosts": ["docs.myc"],
  "upstream": "http://127.0.0.1:8814",
  "service_kind": "docs",
  "priority": 10
}
```

## Tests

```sh
cd spores/sheets
CARGO_INCREMENTAL=0 RUSTC_WRAPPER= RUSTFLAGS='-C debuginfo=0' cargo test
```

`tests/docs_http.rs` exercises the real HTTP routes: create sample, edit sheet,
recalculate `A3`, reload from VFS, verify exact formulas and values, reject a
foreign/missing Desktop header, and fence a stale document write.

Browser proof used Playwright/Chromium against the same route:
create document, type prose, insert sheet, enter `2`, `3`, `=SUM(A1:A2)`,
change A2 to `8`, observe A3 `10`, save, reload.

## Interaction increment

The browser surface now has a real editing floor instead of a six-row preview:

- **Sheets grid**: 18×8 default grid with horizontal/vertical scrolling, a
  formula bar, active-cell and range selection, shift-click/keyboard range
  extension, Tab/Enter/Shift-Tab/Shift-Enter/Alt-arrow navigation, and
  `⌘C`/`⌘V` for tab-separated ranges. Pasted cells go through the same VFS save
  and IronCalc recalculation path as typed cells.
- **Docs Markdown mode**: a Write/Markdown toggle serializes the current block
  model (heading, paragraph, sheet reference) and parses it back. The round trip
  preserves block order, text, heading levels, sheet references and block ids for
  unchanged blocks. It deliberately does not invent inline rich-text formatting
  that the current block model cannot store.
- **Persistence**: both modes use the existing document/workbook VFS writes and
  content-id fencing. There is no second store.

## Design references and licenses

The Docs shell was redesigned against established application templates rather
than a bespoke dashboard:

- **Tiptap Simple Editor / Default demo** (MIT, `ueberdosis/tiptap`) for the
  content-first editor surface and compact menu-bar hierarchy. The framework is
  not wired into this increment; adopting it needs a ProseMirror schema and a
  JS build step, tracked separately.
- **Loam / Spore notes and contacts surfaces** (existing local design
  conventions) for warm-paper tokens, system UI type, sidebar density and
  focus/hover behaviour.
- **Primer React** (MIT) and **Adobe Spectrum CSS** (Apache-2.0) were evaluated
  for application chrome but rejected for this host: React/runtime weight and a
  build-system mismatch with the current static `docs-serve`.
- **BlockNote** (MPL-2.0) is a notebook-mode candidate only, not the default
  editor, because it adds React/ProseMirror and a second content schema.
- **Univer** (Apache-2.0) is a visual/grid reference for Sheets only; IronCalc
  remains the evaluator and fungOS VFS remains the store.

The redesign keeps the existing block model and VFS/MCP write path. It does not
claim full WYSIWYG; the current Write mode remains block-based.

## Honest limits

- Single-editor only. `fungos-vfs` has character/block CRDT code but no
  `soil:doc`/CRDT WIT or host editor surface; this slice does not fake live
  collaboration.
- No per-user document ACL was available. The `X-Fungos-Desktop` guard is a
  scope check; frontdoor routing remains the network boundary.
- This is a host demo, not a Loam web Spore. Loam's static web contract gives VFS
  read/write but has no IronCalc formula endpoint; the existing Sheets Spore is
  command/records-only. The engine and storage are reused, not replaced.
- Nothing was deployed to production. The screenshot and route are local
  evidence.
