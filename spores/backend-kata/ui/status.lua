local M = { name = "Kata Backend", version = "0.1.0" }
function M.render(snapshot) return { revision = 1, title = "Kata Backend", summary = "Run a service in a Kata Containers microVM for untrusted or host-isolated workloads.", items = { "kata-service.sh plan" } } end
return M
