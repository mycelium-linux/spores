-- Headless check for the Are We Mycelium Yet? view. Run from the Spore dir:
--   lua tests/ui_fixture.lua
--
-- The snapshot is generated from examples/input.json; this fails when the
-- projection changes shape, a claim stops naming its canonical task, or the
-- view draws outside the surface.

local source = assert(io.open("../../sdk/ui/ui.lua", "rb"), "ui library missing")
local ui = assert(load(source:read("*a"), "ui"))()
source:close()
package.preload["fungos.ui"] = function() return ui end
ui.debug = true

_G.module = {
  viewport = { width = 1600, height = 1000 },
  inputs = { width = 1600, height = 1000 },
  theme = { title = 28, large = 22, body = 16, small = 13, micro = 11, radius = 10 },
}

local drawn = { rects = {}, texts = {}, buttons = {} }
_G.canvas = {
  rect = function(spec) drawn.rects[#drawn.rects + 1] = spec end,
  text = function(spec) drawn.texts[#drawn.texts + 1] = spec end,
}
_G.widget = { button = function(spec) drawn.buttons[#drawn.buttons + 1] = spec end }

local view = assert(loadfile("ui/yet.lua"))()
local snapshot = assert(loadfile("examples/snapshot.lua"))()
view.render(snapshot)

local function has_text(value)
  for _, node in ipairs(drawn.texts) do
    if node.text == value then return true end
  end
  return false
end

assert(has_text("ARE WE MYCELIUM YET?"), "masthead missing")
assert(has_text("NOT YET"), "verdict missing")
assert(has_text("Evidence"), "evidence stat missing")
assert(has_text("Unknown"), "unknown stat missing")
assert(has_text("Regression"), "regression stat missing")
assert(has_text("Claims"), "claims table missing")
assert(has_text("Existing internal view"), "systems table missing")
assert(has_text("shared-infra-223j"), "canonical task missing")
assert(has_text("theseus-on-loam-p1-director"), "Director task missing")
assert(has_text("fpl/avery/marbles"), "canonical book missing")
assert(has_text("personal/avery/marbles"), "personal book missing")
assert(has_text("unknown"), "unknown row state missing")
assert(has_text("evidence"), "evidence row state missing")

-- The wall budget the fleet view already holds: a page that grows past the
-- stock Canvas cap is not a page this host can present.
local total = #drawn.rects + #drawn.texts
assert(total <= 256, "yet view exceeds the 256-primitive wall budget: " .. total)
assert(total > 80, "expected panels, rows and labels")

for _, list in ipairs({ drawn.rects, drawn.texts }) do
  for _, node in ipairs(list) do
    local x, y = node.translation[1], node.translation[2]
    assert(x >= -4.01 and x <= 4.01, "primitive outside the surface x: " .. x)
    assert(y >= -4.01 and y <= 4.01, "primitive outside the surface y: " .. y)
  end
end

-- The checked-out SDK in CI can lag the repo SDK. The view must still compose
-- without `ui.stat`; prove the fallback keeps the three canonical counts.
local stat_primitive = ui.stat
ui.stat = nil
drawn.rects, drawn.texts, drawn.buttons = {}, {}, {}
view.render(snapshot)
assert(has_text("Evidence"), "fallback evidence stat missing")
assert(has_text("Unknown"), "fallback unknown stat missing")
assert(has_text("Regression"), "fallback regression stat missing")
ui.stat = stat_primitive

local function render_at(w, h)
  drawn.rects, drawn.texts, drawn.buttons = {}, {}, {}
  _G.module.viewport = { width = w, height = h }
  _G.module.inputs = { width = w, height = h }
  view.render(snapshot)
end

local vw, vh = ui.viewport(1001, 937)
assert(vw % 4 == 0 and vh % 4 == 0, "ui.viewport handed back an off-grid size")

for _, size in ipairs({ { 1500, 937 }, { 1001, 701 }, { 800, 601 } }) do
  local w, h = size[1], size[2]
  render_at(w, h)
  local count = #drawn.rects + #drawn.texts
  assert(count > 80, ("%dx%d: render produced only %d primitives"):format(w, h, count))
  assert(count <= 256, ("%dx%d: over the wall budget (%d)"):format(w, h, count))
  for _, list in ipairs({ drawn.rects, drawn.texts }) do
    for _, node in ipairs(list) do
      local x, y = node.translation[1], node.translation[2]
      assert(x >= -4.01 and x <= 4.01,
        ("%dx%d: primitive outside the surface x: %.2f"):format(w, h, x))
      assert(y >= -4.01 and y <= 4.01,
        ("%dx%d: primitive outside the surface y: %.2f"):format(w, h, y))
    end
  end
end

render_at(1600, 1000)
print(string.format("mycelium-yet: ok (%d rects, %d texts, %d primitives)",
  #drawn.rects, #drawn.texts, total))
