-- Presentation only. The native shell owns the four allowlisted actions.
--
-- The bar is a quiet shell strip: identity, an unwrapped workspace chip, the
-- clock. History arrows appear only when a jump actually exists, so a fresh
-- workspace does not show two dead controls.
local i, t = module.inputs, module.theme
local w, h = math.max(i.width or 1200, 1), math.max(i.height or 44, 1)
local p = widget.pixel_space(w, h)
local k = widget.tokens()
local pad = math.max(12, math.min(22, i.padding or k.space.md))
local size = math.max(13, math.min(20, i.labelsize or k.type.small))
local brand_size = size

local function label(id, value, px, ink, font_size)
  local s = font_size or size
  widget.label({
    id = id, text = value, x = p.x(px), y = p.y((h - s) / 2),
    size = s, ink = ink or "muted",
  })
end

local control_h = 34
local control_y = (h - control_h) / 2
local function control(id, value, px, width, enabled, align)
  widget.button({
    id = id, label = value, appearance = "quiet", action = id,
    body = { origin = "desktop-shell" }, enabled = enabled ~= false,
    align = align or "center",
    x = p.x(px), y = p.y(control_y), width = p.w(width), height = p.h(control_h),
  })
end

widget.panel {
  id = "ground", x = -4, y = 4, width = 8, height = 8,
  ink = "surface", opacity = 1, radius = 0,
}
widget.panel {
  id = "rule", x = -4, y = p.y(h - 1), width = 8, height = p.h(1),
  ink = "muted", opacity = 0.16, radius = 0,
}

local left = pad
if w >= 560 then
  local brand = "fungOS"
  label("identity", brand, left, "success", brand_size)
  local brand_w = math.ceil(#brand * brand_size * 0.64)
  left = left + brand_w + 14

  local nav = left
  if i.back then
    control("back", "←", nav, 34, true)
    nav = nav + 36
  end
  if i.forward then
    control("forward", "→", nav, 34, true)
    nav = nav + 36
  end
  if i.back or i.forward then
    left = nav + 4
  end
end

local clock = tostring(i.clock or "--:--"):sub(1, 5)
local clock_w = math.ceil(#clock * size * 0.62)
local clock_x = w - pad - clock_w
label("clock", clock, clock_x, "text", size)

local project = tostring(i.workspace or "workspace")
if #project > 22 then project = project:sub(1, 21) .. "…" end
local project_label = project .. " ▾"
local reserved = clock_w + pad * 2 + 18
local project_w = math.max(96, math.min(280, math.ceil(#project_label * size * 0.60) + 38))
local room = w - left - reserved
if room > 64 then
  project_w = math.min(project_w, room)
else
  project_w = math.max(48, math.min(project_w, w - left - pad))
end
widget.panel {
  id = "workspace-chip", x = p.x(left), y = p.y(control_y),
  width = p.w(project_w), height = p.h(control_h),
  ink = "muted", opacity = 0.14, radius = math.max(8, t.radius), z = 0.1,
}
control("launcher", project_label, left, project_w, true, "left")
left = left + project_w + 10

if i.create and w >= 900 and left + 112 < clock_x - 18 then
  control("create", "＋ New", left, 96, true)
  left = left + 106
end

if w >= 760 and i.sources and i.sources > 0 then
  local source_label = tostring(i.sources) .. " live"
  local source_w = math.ceil(#source_label * (size - 1) * 0.60)
  local source_x = clock_x - 18 - source_w
  if source_x > left + 8 then
    label("sources", source_label, source_x, "muted", size - 1)
  end
end
