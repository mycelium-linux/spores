# Spotify — local Mycelium connector (`dev.fungos.spotify` 0.2.0)

Standalone spore package, authored from scratch 2026-12-22. **Repo
placement is pending** (shared spores repo by publicity, per standing
convention); nothing here is merged into a repo yet.

Local-first: now-playing comes from raspotify/librespot's local
`/run/raspotify/now-playing.json` (then local MPD) on the node itself —
home-pi today — served overlay-only on port 8792 and advertised with a
Mycelium lease (`kind=spotify`, owner-only, TTL 240 / renew 80).

**No Spotify app registration, no client secret, no OAuth, no repeat
asking.** That was the point: the 0.1.0 spore was token-based Web API only,
which meant a registration/secret ask and a prompt whenever it was absent.
Here, a missing source is a quiet typed empty state
(`{state:"unavailable", quiet:true}`) and the Canvas widget renders nothing.

## Layout

- `spore.toml` — manifest (schema 1, UI entry, canvas surface, assets,
  denied transport/host, catalog, lease)
- `tools/spotify-node.sh` — node adapter: `install [--lease-only]`,
  `status`, `now-playing`, `uninstall`; embedded python3 stdlib server
- `ui/status.lua` — owner-audience Canvas now-playing widget
- `docs/man.md` — endpoints, units, configuration, discovery

## Install (on the raspotify node)

```sh
SPOTIFY_NODE_ID=<mycelium node id> tools/spotify-node.sh install
```

If that node has no `mycelium-lease` binary (home-pi is aarch64; the known
binary is x86_64 on agora), install the web unit there without a node id,
and publish the lease from a node that has the binary:

```sh
# on agora, pointing at home-pi's overlay endpoint
SPOTIFY_NODE_ID=<home-pi node id> SPOTIFY_NODE_NAME=home-pi \
SPOTIFY_ENDPOINT='http://[fd7a:115c:a1f0:0:22a9:e2b0:4d9f:5e36]:8792' \
  tools/spotify-node.sh install --lease-only
```

Verify: `mycelium services --kind spotify`, then
`curl 'http://[<overlay>]:8792/now-playing.json'`. The LAN address must
refuse connections — overlay bind only.

## Optional future

OAuth/Web API as an additional, non-blocking source behind the same
normalized shape. Not in 0.2.0; absence must stay quiet.
