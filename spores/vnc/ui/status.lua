-- VNC machine list: one widget, filter=node=<id>. Owner audience only;
-- in share/guest layouts Hysteresis does not place this surface at all.
local M = { name = "vnc-machines", version = "0.1.0" }
function M.render(snapshot)
  local items = {}
  for _, m in ipairs(snapshot.machines or {}) do
    items[#items + 1] = m.name .. " · " .. (m.state or "unknown")
  end
  if #items == 0 then items = { "No VNC machines advertised" } end
  return { revision = 1, title = "VNC", summary = "Your machines", items = items }
end
return M
