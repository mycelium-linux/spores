# Hydranos

One-click Hydranos for Loam: a digest-pinned BitTorrent service Spore with
`acquire.add` / `acquire.list` / `acquire.commit` IPC verbs and VFS
provenance on commit.

![Hydranos Spore](docs/hydranos.png)

![Hydranos Spore on a narrow viewport](docs/hydranos-mobile.png)

- **Spore id:** `dev.fungos.hydranos`
- **Surface:** `hydranos` (`web`)
- **Anycast:** `hydranos.myc` / kind `hydranos`
- **UI / API:** `http://127.0.0.1:8199/` (loopback by default)
- **Image:** `ghcr.io/kheopsian/hydranos@sha256:3f760b62f986bc593930ac0f375891eef6d44cba25dbeb62ae4fe526675d90cc`
- **Adapters:** [`tools/hydranos-service.sh`](tools/hydranos-service.sh) (lifecycle),
  [`tools/hydranos-acquire.sh`](tools/hydranos-acquire.sh) (acquire IPC)

## How it works

Hydranos is upstream self-hosted BitTorrent software
([Kheopsian/Hydranos](https://github.com/Kheopsian/Hydranos), AGPL-3.0) built
to seed a large library from one box, with race and hoard engines, a live web
UI, a native REST API and a qBittorrent-compatible API. This Spore does not
reimplement any of that. It registers the service identity, catalog listing
and manual, claims the `hydranos` anycast name, and ships two host-side
adapters:

- `hydranos-service.sh` is the one-click install: it pulls exactly the pinned
  digest above (never a floating tag), creates explicit `config/` and `data/`
  directories, publishes the UI on loopback only, opens BitTorrent ports
  16171 (race) and 16172 (hoard) on TCP+UDP, and refuses to start a container
  that is not on the pinned digest.
- `hydranos-acquire.sh` is the IPC surface other Spores and agents use. Every
  verb prints one JSON object. `acquire.add` takes a magnet, a `.torrent` URL
  or a `.torrent` file and records a redacted intent record (tracker
  passkeys are stripped, never stored). `acquire.list` returns normalized
  rows. `acquire.commit` verifies the torrent is complete, copies the payload
  into `<vfs-root>/hydranos/<info-hash>/payload/` without touching the seeding
  copy, and writes a `provenance.json` with per-file SHA-256 hashes, the
  info-hash, the pinned image digest and the intent record. Commit is atomic
  (stage, then rename) and idempotent.

## Try it

```sh
soil install --id dev.fungos.hydranos --json
sh spores/hydranos/tools/hydranos-service.sh plan
sh spores/hydranos/tools/hydranos-service.sh install
sh spores/hydranos/tools/hydranos-service.sh health

sh spores/hydranos/tools/hydranos-acquire.sh acquire.add \
  'magnet:?xt=urn:btih:<info-hash>' --category acquire --mode hoard
sh spores/hydranos/tools/hydranos-acquire.sh acquire.list --category acquire
sh spores/hydranos/tools/hydranos-acquire.sh acquire.commit \
  <info-hash> --vfs-root ~/vfs
```

First run prints a one-time setup code in the container log
(`hydranos-service.sh setup-code`); create the admin account from the same
machine or a private network. See [`docs/man.md`](docs/man.md) for routes,
lifecycle, the IPC contract and safety boundaries.

## License

The Spore package is MIT. Hydranos itself is AGPL-3.0 upstream software,
pulled by digest at install time and not redistributed in this package.
