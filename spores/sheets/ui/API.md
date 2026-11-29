# Sheets UI API

`sheet.lua` exports `M.render(context)` and returns a `fungos.ui` tree. It is a
pure projection of a workbook tab plus a `fungos.sheet/calc@1` snapshot: the
Spore calculates with IronCalc, the view only places the resulting values.

## Input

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
