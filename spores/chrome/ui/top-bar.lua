-- Top bar: Desktop identity, project switcher, page position and clock.
-- Mirrors the APK/FireTV shell row: muted Desktop name, PROJECT tag, a quiet
-- project chip, the current page's position, then the clock. No wordmark and
-- no dead history arrows.
local i, t = module.inputs, module.theme
local w, h = math.max(i.width or 1200, 1), math.max(i.height or 44, 1)
local p = widget.pixel_space(w, h)
local k = widget.tokens()
local pad = math.max(12, math.min(22, i.padding or k.space.md))
local size = math.max(13, math.min(20, i.labelsize or k.type.small))
local small = math.max(10, size - 1)

local function label(id, value, px, ink, font_size)
  local s = font_size or size
  widget.label({
    id = id, text = value, x = p.x(px), y = p.y((h - s) / 2),
    size = s, ink = ink or "muted",
  })
end
local function control(id, value, px, width, enabled, align)
  widget.button({
    id = id, label = value, appearance = "quiet", action = id,
    body = { origin = "desktop-shell" }, enabled = enabled ~= false,
    align = align or "center",
    x = p.x(px), y = p.y((h - 30) / 2), width = p.w(width),
    height = p.h(math.min(30, h - 8)),
  })
end

widget.panel {
  id = "ground", x = -4, y = 4, width = 8, height = 8,
  ink = "surface", opacity = 1, radius = 0,
}
widget.panel {
  id = "rule", x = -4, y = p.y(h - 1), width = 8, height = p.h(1),
  ink = "muted", opacity = 0.14, radius = 0,
}

local left = pad
local desktop = tostring(i.desktop or "FPL DESKTOP"):sub(1, 24)
label("desktop", desktop, left, "muted", small)
left = left + math.ceil(#desktop * small * 0.64) + 14

label("project-tag", "PROJECT", left, "muted", small)
left = left + math.ceil(#"PROJECT" * small * 0.64) + 4

local project = tostring(i.workspace or "project")
if #project > 22 then project = project:sub(1, 21) .. "…" end
local project_label = project .. " ▾"
local chip_w = math.max(86, math.min(250, math.ceil(#project_label * size * 0.60) + 34))

local clock = tostring(i.clock or "--:--"):sub(1, 5)
local clock_w = w >= 360 and math.ceil(#clock * size * 0.62) + 10 or 0
local clock_x = w - pad - math.ceil(#clock * size * 0.62)
if clock_w > 0 then
  label("clock", clock, clock_x, "text", size)
end

local page = tostring(i.page or "")
local page_x = left + chip_w + 12
local page_room = clock_x - page_x - 14
if w >= 720 and page_room > 42 and page ~= "" then
  local limit = math.max(4, math.floor(page_room / (small * 0.62)))
  if #page > limit then page = page:sub(1, math.max(1, limit - 1)) .. "…" end
  label("page", page, page_x, "muted", small)
end

local project_h = math.max(18, math.min(30, h - 8))
widget.panel {
  id = "project-chip", x = p.x(left), y = p.y((h - project_h) / 2),
  width = p.w(chip_w), height = p.h(project_h),
  ink = "muted", opacity = 0.14, radius = math.max(8, t.radius), z = 0.1,
}
control("launcher", project_label, left, chip_w, true, "left")
