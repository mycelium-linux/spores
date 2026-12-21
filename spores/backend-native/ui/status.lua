local M = { name = "Native Backend", version = "0.1.0" }
function M.render(snapshot) return { revision = 1, title = "Native Backend", summary = "Supervise a trusted service binary as an unprivileged per-user native process.", items = { "native-service.sh install prometheus --binary ... --health-url ..." } } end
return M
