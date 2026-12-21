-- Prometheus is a service Spore; this tiny static view is only a launcher
-- fallback for hosts that open a Canvas surface.
local M = { name = "prometheus-status", version = "0.1.0" }
function M.render(snapshot)
  return {
    revision = 1,
    title = "Prometheus",
    summary = "Loam Spore metrics · soil:metrics auto-discovery",
    items = { "Open https://prom.fpl.dev/", "prom.myc / prometheus", "file_sd targets carry spore_id labels" },
  }
end
return M
