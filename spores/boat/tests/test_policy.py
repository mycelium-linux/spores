import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "tools"))
from policy import plan, check_scale, BoatError

def expect_error(fn, kind):
    try:
        fn()
    except BoatError as e:
        assert e.kind == kind, (e.kind, kind)
        return
    raise AssertionError(f"expected {kind}")

# Tonight's proof shape: one small node, 30 min TTL, within included hours.
p = plan({"size": "small", "ttl_seconds": 1800, "count": 1,
          "budget_hours": 1.0}, 553.63, "elastic-bob-proof-20261220-01")
assert p["projected_hours"] == 0.25
assert p["projected_overage_dollars"] == 0.0
assert check_scale(p, p["digest"])

expect_error(lambda: plan({"ttl_seconds": 99999}, 100, "k"), "budget-exceeded")
expect_error(lambda: plan({"count": 99}, 100, "k"), "budget-exceeded")
expect_error(lambda: plan({"size": "xlarge"}, 100, "k"), "invalid-profile")
expect_error(lambda: check_scale(p, "deadbeef"), "plan-digest-stale")

p2 = plan({"size": "large", "ttl_seconds": 7200, "count": 4,
           "budget_hours": 100}, 1.0, "k2")
assert p2["projected_overage_dollars"] > 0
expect_error(lambda: check_scale(p2, p2["digest"]), "budget-exceeded")
assert check_scale(p2, p2["digest"], overage_approved=True)
print("policy tests pass")
