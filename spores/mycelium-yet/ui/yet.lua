-- Are We Mycelium Yet?: a pure projection over canonical claims.
--
-- The snapshot is built by `mycelium-yet`; this file only paints it. It reads
-- no clock, file, socket or environment. Evidence is shown exactly as the
-- canonical task supplied it; unknown is not rounded up to a yes.

local ui = require("fungos.ui")

local M = { name = "mycelium-yet", version = "0.1.0" }

local W, H = 1200, 900

local DEFAULT_THEME = {
  title = 28, large = 22, body = 16, small = 13, micro = 10, radius = 10,
}

local function theme()
  return (_G.module and _G.module.theme) or DEFAULT_THEME
end

local function status_ink(value)
  local inks = {
    evidence = "success", unknown = "warning", regression = "danger",
    ok = "success", warn = "warning", crit = "danger", muted = "muted",
  }
  return inks[tostring(value or "")] or "muted"
end

local function columns_of(spec)
  local out = {}
  for index, column in ipairs((spec and spec.columns) or {}) do
    out[index] = {
      key = column.key,
      label = column.label or column.key,
      width = column.width or 1,
      align = column.align,
    }
  end
  return out
end

local function table_node(spec, props)
  props.columns = columns_of(spec)
  props.rows = (spec and spec.rows) or {}
  return ui.table(props)
end

local function use_viewport()
  W, H = ui.viewport(W, H)
end

function M.render(snapshot)
  snapshot = snapshot or {}
  use_viewport()
  local pad = 16
  local gap = 8
  local header_h = 64
  local stats_h = 80
  local verdict_h = 76
  local footer_h = 20
  local rest = math.max(320, H - pad * 2 - header_h - stats_h - verdict_h - footer_h - gap * 5)
  local function quantize(value) return math.max(4, math.floor(value / 4) * 4) end
  local claims_h = quantize(rest * 0.66)
  local systems_h = quantize(rest - claims_h)

  local stats = {}
  for index, item in ipairs(snapshot.counts or {}) do
    local ink = status_ink(item.status)
    if ui.stat then
      stats[index] = ui.stat {
        id = "yet-stat-" .. index,
        label = item.label,
        value = item.value,
        unit = item.unit,
        status = item.status,
        status_ink = ink,
        h = stats_h,
      }
    else
      -- Older SDK checkouts do not have the stat primitive. Keep the same
      -- three cards with ordinary tree nodes so the view composes everywhere.
      stats[index] = ui.column {
        id = "yet-stat-" .. index,
        h = stats_h,
        gap = "none",
        children = {
          ui.text(tostring(item.label or ""), { style = "caption", ink = "muted" }),
          ui.text(tostring(item.value or 0) .. " " .. tostring(item.unit or ""),
            { style = "heading", ink = ink }),
          ui.text(tostring(item.status or ""), { style = "caption", ink = ink }),
        },
      }
    end
  end

  local verdict = snapshot.verdict or {}
  local verdict_ink = status_ink(verdict.state)

  ui.present(
    ui.column {
      h = H,
      pad = pad,
      gap = gap,
      children = {
        ui.row {
          widths = { 0.68, 0.32 },
          children = {
            ui.column {
              gap = "none",
              children = {
                ui.text(snapshot.title or "ARE WE MYCELIUM YET?", { style = "title", ink = "text" }),
                ui.text(snapshot.subtitle or "canonical Marbles claims · evidence / unknown / regression",
                  { style = "caption", ink = "muted" }),
              },
            },
            ui.row {
              align = "end",
              gap = "sm",
              children = {
                ui.text("●", { style = "caption", ink = verdict_ink }),
                ui.text(tostring(snapshot.status or "unknown"),
                  { style = "caption", ink = verdict_ink }),
                ui.text("·", { style = "caption", ink = "muted" }),
                ui.text(tostring(snapshot.captured or ""),
                  { style = "caption", ink = "muted" }),
              },
            },
          },
        },
        ui.row {
          widths = { 0.34, 0.33, 0.33 },
          gap = "sm",
          children = stats,
        },
        ui.card {
          h = verdict_h,
          children = {
            ui.row {
              widths = { 0.18, 0.82 },
              gap = "md",
              children = {
                ui.text(tostring(verdict.label or "UNKNOWN"), {
                  style = "heading", ink = verdict_ink,
                }),
                ui.column {
                  gap = "none",
                  children = {
                    ui.text(tostring(verdict.detail or "no canonical claims were supplied"), {
                      style = "body", ink = "text",
                    }),
                    ui.text("A claim is evidenced only when its canonical task carries evidence; open or review is not a yes.",
                      { style = "caption", ink = "muted" }),
                  },
                },
              },
            },
          },
        },
        table_node(snapshot.claims, {
          id = "yet-claims",
          title = "Claims",
          subtitle = "one row per canonical task; unmapped claims stay unknown",
          status = tostring(#((snapshot.claims or {}).rows or {})) .. " claims",
          h = claims_h,
          row_h = 20,
          zebra = true,
          row_key = "task",
        }),
        table_node(snapshot.systems, {
          id = "yet-systems",
          title = "Existing internal view",
          subtitle = "Marbles, Loam, VFS and fleet facts the view already owns",
          status = tostring(#((snapshot.systems or {}).rows or {})) .. " surfaces",
          h = systems_h,
          row_h = 20,
          zebra = false,
          row_key = "system",
        }),
        ui.text(tostring(snapshot.footer or "mycelium-yet"), {
          style = "caption", ink = "muted",
        }),
      },
    },
    theme()
  )
end

return M
