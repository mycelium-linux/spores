-- Hydranos is a service Spore; this tiny static view is only a launcher
-- fallback for hosts that open a Canvas surface. The real surface is the
-- Hydranos web UI on loopback and the acquire IPC verbs in docs/man.md.
local M = { name = "hydranos-status", version = "0.1.0" }
function M.render(snapshot)
  return {
    revision = 1,
    title = "Hydranos",
    summary = "One-click BitTorrent acquire · digest-pinned · VFS provenance",
    items = {
      "Open http://127.0.0.1:8199/",
      "hydranos.myc / hydranos",
      "acquire.add · acquire.list · acquire.commit",
    },
  }
end
return M
