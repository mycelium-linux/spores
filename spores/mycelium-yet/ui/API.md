# Are We Mycelium Yet? Lua API

`ui/yet.lua` is a pure projection of the snapshot produced by `mycelium-yet`.
It answers with canonical Marbles task IDs and explicit evidence/unknown/
regression states; it does not infer a yes from a description.

## Entrypoint

```lua
local view = require("yet")
view.render(snapshot)
```

`render` builds the tree and calls `ui.present`. It reads only
`module.viewport` / `module.inputs` and `module.theme`; it has no WIT imports,
no clock, no filesystem and no network.

## Snapshot

```lua
{
  schema = 1,
  title = "ARE WE MYCELIUM YET?",
  subtitle = string,
  status = "yes" | "not-yet" | "regression" | "unknown",
  captured = string,                -- supplied by the producer, never a clock
  verdict = { label, detail, state },
  counts = {                        -- exactly Evidence / Unknown / Regression
    { label, value, unit, status },
  },
  claims = {
    columns = { { key, label, width, align? } },
    rows = {
      { claim, task, book, state, task_status, evidence, detail, ink },
    },
  },
  systems = {
    columns = { ... },
    rows = {
      { system, state, detail, source, task },
    },
  },
  footer = string,
}
```

Rows are strings (and one `ink` role) so the table can render them without
knowing the projection's Rust types. `task` is the canonical task id; `book` is
the book it came from. `state` is the projection's classification.

## Actions

None. This is a read-only answer surface: no filter, no mutation, no drill-in.
A host may link the canonical task id or the existing `marbles.myc` view; it must
not add a write action here.

## Slots

None.

## Components

`ui.column`, `ui.row`, `ui.card`, `ui.text`, `ui.stat` and `ui.table` from
`fungos.ui`. The view draws no raw rectangle and names no colour; spacing and
type come from the library and host theme.

## Theme/config

The view names ink roles, never colours: `text`, `muted`, `success`, `warning`,
`danger` and `muted`. Type sizes and spacing come from the host theme's
`title`, `heading`, `body`, `caption` and `micro` tokens through `fungos.ui`;
the view's built-in defaults are only the authoring fallback when no theme is
present. There is no app config, no runtime preference file and no second theme
source.

## Stable ids

- `yet-stat-1..3`
- `yet-claims`
- `yet-systems`

Table rows follow the library's `<table>-row-<index>-<row_key>` shape.

## Authority

The view cannot read a file, call a clock, open a socket or load code. The host
owns the input file, the canonical task reads and the page. A claim is
`evidence` only when the task's evidence records say so; `unknown` is a valid
answer, not a gap to hide.
