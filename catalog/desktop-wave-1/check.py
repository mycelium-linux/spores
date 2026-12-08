#!/usr/bin/env python3
"""Validate desktop catalog recipes. Catalog-only; no installer/store behavior."""
from __future__ import annotations

import re
import tomllib
from pathlib import Path

ALLOWED_CATEGORIES = {
    "communication", "developer-tools", "education", "games", "graphics",
    "media", "network", "productivity", "science", "security", "system", "utilities",
}
HEX64 = re.compile(r"^[0-9a-f]{64}$")
SECRET = re.compile(r"(?i)(BEGIN (RSA|OPENSSH|EC|PGP) PRIVATE KEY|api[_-]?key\s*=\s*['\"][^'\"]+|password\s*=\s*['\"][^'\"]+|secret\s*=\s*['\"][^'\"]+|private[_-]?key\s*=\s*['\"][^'\"]+)")


def load(path: Path) -> dict:
    with path.open("rb") as f:
        return tomllib.load(f)


def find_secret_keys(value, path=""):
    found = []
    if isinstance(value, dict):
        for key, item in value.items():
            key_l = str(key).lower()
            if key_l in {"api_key", "apikey", "password", "secret", "private_key", "client_secret"} and isinstance(item, str) and item.strip():
                found.append(f"{path}.{key}" if path else str(key))
            found.extend(find_secret_keys(item, f"{path}.{key}" if path else str(key)))
    elif isinstance(value, list):
        for i, item in enumerate(value):
            found.extend(find_secret_keys(item, f"{path}[{i}]"))
    return found


def validate_recipe(data: dict, path: Path) -> list[str]:
    errors: list[str] = []
    if data.get("schema") != "mycelium.desktop-catalog.recipe.v1":
        errors.append("recipe schema mismatch")
    app = data.get("app") or {}
    for key in ("id", "name", "version", "summary", "description", "homepage", "license", "source_repo", "source_tag", "source_commit", "release_url"):
        if not app.get(key):
            errors.append(f"app.{key} is required")
    commit = str(app.get("source_commit", ""))
    if commit and not re.fullmatch(r"[0-9a-f]{40}", commit):
        errors.append("app.source_commit must be a full 40-hex commit")
    if not str(app.get("license", "")).strip():
        errors.append("license is required")
    catalog = data.get("catalog") or {}
    cats = catalog.get("categories") or []
    if not cats or any(c not in ALLOWED_CATEGORIES for c in cats):
        errors.append("catalog.categories must use the fixed vocabulary")
    lifecycle = data.get("lifecycle") or {}
    for key in ("install_scope", "install_method", "launch", "close", "reopen", "update", "rollback", "uninstall"):
        if not lifecycle.get(key):
            errors.append(f"lifecycle.{key} is required")
    if lifecycle.get("install_scope") != "per-user":
        errors.append("only per-user install scope is accepted in this wave")
    if lifecycle.get("install_method") not in ("upstream-archive", "upstream-dmg", "native-package-manager"):
        errors.append("install_method must be upstream-archive/upstream-dmg/native-package-manager")
    if lifecycle.get("preserve_user_files") is not True:
        errors.append("lifecycle.preserve_user_files must be true")
    for bad in ("pre_install_script", "post_install_script", "install_script", "allow_any_path"):
        if bad in data:
            errors.append(f"forbidden executable/broad key: {bad}")
    platforms = data.get("platforms") or {}
    if not platforms:
        errors.append("at least one platform is required")
    for name, p in platforms.items():
        if not isinstance(p, dict):
            errors.append(f"platform {name} must be a table")
            continue
        available = p.get("available")
        if not isinstance(available, bool):
            errors.append(f"platform {name}.available must be boolean")
            continue
        if available:
            for key in ("artifact", "sha256", "size", "package"):
                if key not in p:
                    errors.append(f"platform {name} missing {key}")
            if not str(p.get("artifact", "")).startswith("https://"):
                errors.append(f"platform {name}.artifact must be https")
            if not HEX64.fullmatch(str(p.get("sha256", ""))):
                errors.append(f"platform {name}.sha256 must be 64 lowercase hex")
            if not isinstance(p.get("size"), int) or p.get("size") <= 0:
                errors.append(f"platform {name}.size must be positive")
        elif not p.get("reason"):
            errors.append(f"unavailable platform {name} needs a reason")
    assoc = data.get("file_associations") or {}
    for ext, value in assoc.items():
        if not (ext.startswith(".") or "/" in ext):
            errors.append(f"file association {ext} must be an extension or MIME type")
        if not isinstance(value, dict) or not value.get("mime"):
            errors.append(f"file association {ext} needs mime")
    vfs = data.get("vfs") or {}
    if vfs.get("association_scope") not in ("explicit-open-path", "explicit-user-selected"):
        errors.append("vfs.association_scope must be explicit")
    if vfs.get("requested_grants") != []:
        errors.append("this wave requests no VFS grants")
    if vfs.get("acl_review_required") is not True:
        errors.append("vfs.acl_review_required must be true")
    mcp = data.get("mcp") or {}
    if mcp.get("native") is True:
        for key in ("loopback_only", "token_file_0600", "permission_separate_from_install"):
            if mcp.get(key) is not True:
                errors.append(f"mcp.{key} must be true")
        if mcp.get("allow_any_path") is not False:
            errors.append("mcp.allow_any_path must be false")
        if mcp.get("enabled_by_default") is not False:
            errors.append("mcp.enabled_by_default must be false")
        if "reviewed_code" not in mcp:
            errors.append("mcp.reviewed_code must be explicit")
    text = path.read_text()
    if SECRET.search(text):
        errors.append("secret-looking material found in recipe")
    for key in find_secret_keys(data):
        errors.append(f"secret key is forbidden: {key}")
    return errors


def validate_inventory(data: dict, path: Path) -> list[str]:
    errors: list[str] = []
    if data.get("schema") != "mycelium.desktop-catalog.inventory.v1":
        errors.append("inventory schema mismatch")
    apps = data.get("apps") or []
    if not apps:
        errors.append("inventory has no apps")
    for app in apps:
        for key in ("id", "name", "version", "license", "source", "release_evidence", "status"):
            if not app.get(key):
                errors.append(f"inventory app missing {key}")
        platforms = app.get("platforms") or {}
        if not platforms:
            errors.append(f"{app.get('id')}: no platforms")
        for name, p in platforms.items():
            if not isinstance(p, dict):
                errors.append(f"{app.get('id')}/{name}: platform must be table")
                continue
            available = p.get("available")
            if available not in (True, False, "unknown"):
                errors.append(f"{app.get('id')}/{name}: available must be true/false/unknown")
            if available is False and not p.get("reason"):
                errors.append(f"{app.get('id')}/{name}: unavailable needs reason")
            if available in (True, "unknown") and not p.get("evidence"):
                errors.append(f"{app.get('id')}/{name}: needs evidence")
    if SECRET.search(path.read_text()):
        errors.append("secret-looking material found in inventory")
    for key in find_secret_keys(data):
        errors.append(f"secret key is forbidden: {key}")
    return errors


def check_dir(root: Path = Path(__file__).parent) -> dict:
    wave = load(root / "wave.toml")
    errors = []
    if wave.get("schema") != "mycelium.desktop-catalog.wave.v1":
        errors.append("wave schema mismatch")
    for name in wave.get("recipes", []):
        data = load(root / name)
        errors.extend(f"{name}: {e}" for e in validate_recipe(data, root / name))
    inv = load(root / wave["inventory"])
    errors.extend(f"{wave['inventory']}: {e}" for e in validate_inventory(inv, root / wave["inventory"]))
    return {"ok": not errors, "errors": errors, "wave": wave.get("id"), "recipes": wave.get("recipes", []), "inventory": wave.get("inventory")}


if __name__ == "__main__":
    result = check_dir()
    print(result)
    raise SystemExit(0 if result["ok"] else 1)
