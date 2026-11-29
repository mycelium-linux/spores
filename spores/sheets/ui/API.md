# Sheets UI API

`sheet.lua` exports `M.render(context)` and returns a `fungos.ui` tree. It is a
pure projection of a workbook tab plus a `fungos.sheet/calc@1` snapshot: the
Spore calculates with IronCalc, the view only places the resulting values.

## Snapshot

The host supplies a flat snapshot:

```lua
{
  tab = "fpl-cash",
  title = "Engineering program revenue",
  subtitle = "estimate · 2026-11-07",
  provenance = "estimate",
  column_label = "LINE",
  columns = { "Y1", "Y2" },
  rows = {
    { id = "accounts", label = "Accounts", format = "count", values = { 103, 431 } },
    { id = "cash", label = "Cash", format = "money", values = { -100, 200 } },
  },
  assumptions = { { label = "Churn", value = "15% / year" } },
}
```

`rows[].format` is one of `count`, `money`, `money2`, or `percent`. Optional
`column_formats` overrides the row format per column, and `label_width` widens
the label column. Missing values render as `—`; negative money renders in the
`danger` role. The view uses `ink`, `fill` and `line` roles, never literal RGB.

## Output

`M.render(context)` returns a `fungos.ui` tree rooted at `sheet-root`. It is
deterministic for a given snapshot; it performs no arithmetic, I/O, clock reads,
or actions. The view is intentionally read-only: recalculation and persistence
belong to the Spore's `calc`/record path.

## Host contract

The host must supply `fungos.ui` with:

- `column`, `row`, `text`, `rule`, `push`;
- theme tokens for `primary`, `text`, `muted`, `surface`, `line`, `danger`;
- the `present` step that lays out and paints the returned tree.

The host owns `fungos.ui`, theme resolution, and input; this view owns only the
tree. The `ui.rule` and `fill` nodes are host styling primitives, not content.

## Check

```sh
luac -p spores/sheets/ui/sheet.lua
cargo test -p sheets-spore
```

The formula parity tests are the semantic check; the UI file has no logic that
can be tested without a Canvas host.

## Entrypoint

`ui/sheet.lua` exports `M.render(context) -> table`. It builds a `fungos.ui`
tree; the Canvas host presents it. It does not call `ui.present` itself.

## Actions

None. The view is read-only. Recalculation and persistence are the Spore's
`calc` command and record path, not a UI action.

## Slots

None. The sheet is a complete view, not a named region contributed into another
window.

## Components

`fungos.ui` only: `ui.column`, `ui.row`, `ui.text`, `ui.rule`, `ui.push`.
`ui.rule` and a `fill` token are the only non-text nodes; both are host styling,
not content.

## Theme/config

The view names ink roles (`primary`, `text`, `muted`, `line`, `danger`) and fill
roles (`surface`); it never names RGB. Type sizes and row heights are local
authoring constants in the view, not a second host theme.

## Stable ids

The root is `sheet-root`; supporting ids are `sheet-header`, `sheet-grid`,
`sheet-columns`, and per-row `row.id` plus `row.id-<column>`. A row id comes from
the snapshot producer and must be stable across polls.

## Authority

No ambient authority: no filesystem, clock, network, environment, process, or
action bus. The view reads only the snapshot it is handed and returns nodes.
