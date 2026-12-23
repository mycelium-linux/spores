-- dev.fungos.spotify 0.2.0 — owner-audience Canvas status widget.
-- Local-first: renders the Mycelium lease kind=spotify endpoint
-- (GET /now-playing.json on the overlay). No Spotify app registration,
-- no OAuth, no secret. Unavailable is quiet: the widget renders nothing
-- rather than prompting to connect an account.
--
-- Expected payload:
-- { source="mycelium-spotify", title, artist, album, uri, track_uri,
--   playing, state="playing"|"paused"|"stopped"|"unavailable",
--   elapsed_seconds, duration_seconds, cover_url, device, updated_at }

local M = {}

M.id = "dev.fungos.spotify"
M.audience = "owner"
M.lease_kind = "spotify"
M.capabilities = { "spotify.now-playing", "spotify.playback.read" }

local function fmt_time(seconds)
  if not seconds then return nil end
  seconds = math.floor(seconds)
  return string.format("%d:%02d", math.floor(seconds / 60), seconds % 60)
end

-- np: decoded /now-playing.json table, or nil when the lease/endpoint
-- is absent. Returns a widget description, or nil to render nothing.
function M.render(np)
  if not np or np.state == "unavailable" or np.quiet then
    return nil -- quiet empty state; never prompt for registration
  end
  if not np.title then
    return nil
  end
  local subtitle = np.artist or ""
  if np.album and np.album ~= "" then
    subtitle = subtitle ~= "" and (subtitle .. " — " .. np.album) or np.album
  end
  local progress = nil
  if np.elapsed_seconds and np.duration_seconds and np.duration_seconds > 0 then
    progress = {
      elapsed = fmt_time(np.elapsed_seconds),
      duration = fmt_time(np.duration_seconds),
      fraction = math.min(1, np.elapsed_seconds / np.duration_seconds),
    }
  end
  return {
    kind = "now-playing",
    audience = "owner",
    title = np.title,
    subtitle = subtitle,
    cover_url = np.cover_url,
    playing = np.playing and true or false,
    state = np.state,
    device = np.device,
    uri = np.track_uri or np.uri,
    progress = progress,
  }
end

return M
