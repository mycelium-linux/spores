import tomllib
import unittest
from pathlib import Path
import check

HERE = Path(__file__).resolve().parent
BASE = tomllib.loads((HERE / "solidcraft.toml").read_text())


class CatalogTests(unittest.TestCase):
    def test_catalog_wave_valid(self):
        result = check.check_dir(HERE)
        self.assertTrue(result["ok"], result["errors"])

    def test_missing_checksum_rejected(self):
        d = tomllib.loads((HERE / "blender.toml").read_text())
        del d["platforms"]["linux-x86_64"]["sha256"]
        self.assertTrue(check.validate_recipe(d, HERE / "blender.toml"))

    def test_unavailable_platform_needs_reason(self):
        d = tomllib.loads((HERE / "blender.toml").read_text())
        d["platforms"]["linux-aarch64"] = {"available": False}
        self.assertTrue(any("reason" in e for e in check.validate_recipe(d, HERE / "blender.toml")))

    def test_allow_any_path_rejected(self):
        d = tomllib.loads((HERE / "solidcraft.toml").read_text())
        d["mcp"]["allow_any_path"] = True
        self.assertTrue(any("allow_any_path" in e for e in check.validate_recipe(d, HERE / "solidcraft.toml")))

    def test_secret_rejected(self):
        d = tomllib.loads((HERE / "solidcraft.toml").read_text())
        d["app"]["api_key"] = "sk-test-value"
        # Validator is intentionally strict on keys and values.
        self.assertTrue(check.validate_recipe(d, HERE / "solidcraft.toml"))

    def test_broad_vfs_grant_rejected(self):
        d = tomllib.loads((HERE / "blender.toml").read_text())
        d["vfs"]["requested_grants"] = ["**"]
        self.assertTrue(any("no VFS grants" in e for e in check.validate_recipe(d, HERE / "blender.toml")))

    def test_inventory_unknown_requires_evidence(self):
        d = tomllib.loads((HERE / "inventory.toml").read_text())
        d["apps"][0]["platforms"]["linux-aarch64"] = {"available": "unknown"}
        self.assertTrue(check.validate_inventory(d, HERE / "inventory.toml"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
