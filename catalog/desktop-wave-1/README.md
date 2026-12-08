# Desktop catalog wave 1

This directory is **catalog input only**. It is not a store, installer, package
manager, signing authority, or a parallel registry.

`store.myc` / `soil-store` remains the only signed catalog and install authority.
The existing store owner (`mycelium-pvbq`, epic `mycelium-27wm`) must accept
these records through that canonical publisher interface. No installer or
`spore.toml` package is added here.

## Contents

- `wave.toml` — wave identity and owner/task links
- `solidcraft.toml` — verified stable upstream recipe
- `blender.toml` — verified LTS upstream recipe
- `inventory.toml` — next-wave inventory with explicit verified/unknown/unsupported platforms
- `check.py` — catalog-only validation
- `test_check.py` — validator tests

## Safety boundaries

- No secrets, tokens, keys, or credentials in manifests.
- No arbitrary script execution grants.
- MCP/plugin integration is optional, separately consented, pinned, and not
  enabled by installation. SolidCraft's native MCP is loopback/token-gated and
  does not permit `--allow-any-path` in this recipe.
- VFS file associations request no grants here. Store/ACL owner must approve
  explicit open/read/write scopes.
- Platform availability is separate per macOS ARM64, Linux x86_64 and Linux
  aarch64. Unsupported/unknown is explicit.
- Canary work is disposable Linux only; no macOS canary was authorized.
- No production install, new spend, or broad infrastructure change.

## Check

```sh
cd catalog/desktop-wave-1
python3 -m unittest -v test_check.py
python3 check.py
```
