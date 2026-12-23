# dev.fungos.spotify (0.2.0) — local Mycelium Spotify connector

Local-first now-playing for Spotify Connect receivers already on the fleet
(raspotify/librespot, e.g. home-pi) and local MPD. This replaces the 0.1.0
token-based Web API shape: **no Spotify app registration, no client secret,
no OAuth flow, and no repeat asking to connect an account.** If there is no
local source, the connector reports a quiet typed empty state and renders
nothing.

## How it works

`tools/spotify-node.sh` is the node adapter (POSIX sh + embedded python3
stdlib server, no dependencies). On the node that runs raspotify/MPD:

```
spotify-node.sh install     # systemd user units + lease (see below)
spotify-node.sh status      # unit status + healthz + now-playing
spotify-node.sh now-playing # normalized JSON (quiet empty state if down)
spotify-node.sh uninstall   # disable + remove units
```

`install` writes two systemd **user** units (linger should be on):

- `fungos-spotify-web.service` — HTTP server bound **only** to the node's
  Mycelium overlay IPv6 (`fd7a:115c:a1f0:0:*`), port **8792**. It refuses to
  bind LAN or loopback if no overlay address exists.
- `fungos-spotify-lease.service` — only when a `mycelium-lease` binary exists
  (`~/.local/bin/mycelium-lease`, else `/usr/local/bin/mycelium-lease`) and
  `SPOTIFY_NODE_ID` is set. Publishes `--kind spotify --ttl 240 --every 80`
  with attributes `capabilities=spotify.now-playing+spotify.playback.read`,
  `acl=owner-only`, `spore_id=dev.fungos.spotify`, `node_name`, `healthz`.

`install --lease-only` publishes just the lease (for a node that has
`mycelium-lease` while the endpoint lives on a node that does not — e.g.
agora publishing for home-pi, which has no aarch64 `mycelium-lease`).
Set `SPOTIFY_ENDPOINT`, `SPOTIFY_NODE_ID`, `SPOTIFY_NODE_NAME` accordingly.

## Endpoints (overlay only)

- `GET /now-playing.json` — normalized:
  `{source:"mycelium-spotify", title, artist, album, uri, track_uri,
  playing, state, elapsed_seconds, duration_seconds, cover_url, device,
  updated_at}`. `cover_url` is the first line of raspotify's multi-line
  value. Sources, in order: `/run/raspotify/now-playing.json`, then MPD
  `status`+`currentsong` on `127.0.0.1:6600`.
- `GET /healthz` — `{ok:true, source, state, device, updated_at}`.
- `POST /control {"action":"resume"|"pause"|"play"}` — forwarded to the
  local MPD protocol (`pause 0` / `pause 1` / `play`) when MPD responds.
  raspotify/librespot has no local control channel, so without MPD this is
  a typed `501 {error:"control_unavailable", quiet:true}` — never a prompt.

Missing/unreadable source: HTTP 200
`{state:"unavailable", quiet:true, playing:false, title:null, ...}`.
Consumers (Canvas widget `ui/status.lua`, owner audience) render nothing.

## Configuration (env, at install time)

`SPOTIFY_BIND_ADDR`, `SPOTIFY_PORT` (8792), `SPOTIFY_NOW_PLAYING_FILE`
(`/run/raspotify/now-playing.json`), `SPOTIFY_MPD_HOST`/`SPOTIFY_MPD_PORT`
(`127.0.0.1:6600`), `SPOTIFY_DEVICE`, `SPOTIFY_NODE_ID`, `SPOTIFY_NODE_NAME`,
`SPOTIFY_ENDPOINT`, `SPOTIFY_LEASE_BIN`, `SPOTIFY_INSTALL_DIR`.

## Discovery

Consumers find the endpoint via the Mycelium lease:
`mycelium services --kind spotify`, then `GET <endpoint>/now-playing.json`.
Owner-only ACL; the endpoint itself is reachable only on the overlay.

## Optional future: OAuth

A Web API source (account-level playback across devices) could be added
later behind the same normalized shape and lease kind. It is deliberately
not part of 0.2.0 and must never become a blocking prompt: local sources
win, OAuth absence stays quiet.
