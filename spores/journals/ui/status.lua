-- Journals has no module; this tiny static view is only a launcher fallback for
-- hosts that open a Canvas surface instead of the web reading room.
local M = { name = "journals-status", version = "0.1.0" }
function M.render(snapshot)
  return {
    revision = 1,
    title = "Journals",
    summary = "Executed Soil notebooks — open journals.myc in a browser.",
    items = { "Open journals.myc", "Offline reading room", "Live kernels run in Loam" },
  }
end
return M
