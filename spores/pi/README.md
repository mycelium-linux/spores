# Pi

Managed Pi coding agent ACP adapter for a Desktop.

- **Spore id:** `fpl.pi`
- **Version:** `0.1.0`
- **Surface:** `native`
- **Homepage:** https://github.com/FuturePresentLabs/fpl-pi-spore

`fpl.pi` is the canonical Pi ACP provider, installed and scoped per Desktop.
It normalizes Pi fleet sessions into `soil:agents` and never spawns a harness
itself: the Pi process and its ACP endpoint (`pi-fleetd`) live outside the
Spore, and the Desktop profile allowlists the endpoint the Spore may reach.

The module is the same Soil/Wasm ACP adapter as
[`spores/acp-agents`](../acp-agents) (`dev.mycelium.acp-agents`), pinned under
the `fpl.pi` identity with Desktop-scoped grant wording. `src/`, `wit/`,
`Cargo.toml`/`Cargo.lock`, and `module.wasm` are byte-identical to
`acp-agents` at the time of landing; only `spore.toml` and `spore.lock`
differ.

## Grants

- `soil:http` — reach the ACP endpoint the Desktop profile allowlists
- `soil:vfs` — read the Desktop profile and `agents/acp.json`
- `soil:vfs-mut` — write canonical ACP thread events in the Desktop
- `wasi:cli`, `wasi:clocks`, `wasi:io` — WASI runtime imports emitted by the
  component target

Host `process`, `secrets`, and `environment` are denied. The Spore holds no
credential material; inference credentials stay with Bifrost/Geode outside the
package.

## Provenance and trust status

This is the exact package installed on pris/batty (and staged on boat
bx_8axj5u68) on 2026-12-20, landed unchanged so the running artifact is in
Git:

- `module.wasm` sha256
  `3d4ba000d48092d7cdd6315ae23916b29c97c88bb09a6abf776c4eba4edc52e6`
  (334,933 B)
- `spore.toml` sha256
  `85b9fd49ba52c0a3295a3f946e6b4f76ddf1de0dccdda7c0953ad59dbbbf93a3`
- `spore.lock` package digest
  `5abcf5469c5380d4e0394b180ed304a2fa90bff9d0c1b8c5328f27b9bac5688b`

The package is **unsigned**: installs to date used `--allow-unsigned-dev`.
There is no signed one-click catalogue/managed recipe for Pi yet; signing and
a catalogue entry are follow-ups, as is a `docs/man.md` (adding one changes
the lock digest, so it should land with a version bump and relock rather than
silently diverging from the installed 0.1.0).

## License

MIT.
