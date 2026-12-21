local M = { name = "Shroud Backend", version = "0.1.0" }
function M.render(snapshot) return { revision = 1, title = "Shroud Backend", summary = "Run a service in a Shroud microVM with explicit config, TSDB and overlay mounts.", items = { "shroud-service.sh plan" } } end
return M
