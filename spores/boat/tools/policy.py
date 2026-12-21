#!/usr/bin/env python3
"""Budget/consent policy for the boat spore. Pure functions, offline
testable. The host plugin calls plan() before any boat.dev API call;
scale() refuses anything plan() would not have produced."""
import hashlib, json

MAX_TTL = 7200
MAX_COUNT = 4
SIZES = {"small": 0.5, "default": 1.0, "large": 2.0}  # billing multipliers
OVERAGE_PER_HOUR = 0.036

class BoatError(Exception):
    def __init__(self, kind, detail, remediation=""):
        super().__init__(f"{kind}: {detail}")
        self.kind, self.detail, self.remediation = kind, detail, remediation
    def as_dict(self):
        return {"error": self.kind, "detail": self.detail,
                "remediation": self.remediation, "retryable": False}

def plan(profile, included_hours_remaining, idempotency_key):
    size = profile.get("size", "default")
    if size not in SIZES:
        raise BoatError("invalid-profile", f"unknown size {size!r}",
                        "use small, default, or large")
    ttl = int(profile.get("ttl_seconds", 1800))
    count = int(profile.get("count", 1))
    budget = float(profile.get("budget_hours", 1.0))
    if ttl > MAX_TTL:
        raise BoatError("budget-exceeded", f"ttl {ttl}s exceeds cap {MAX_TTL}s",
                        "shorten ttl or raise the policy cap with approval")
    if count > MAX_COUNT:
        raise BoatError("budget-exceeded", f"count {count} exceeds cap {MAX_COUNT}",
                        "scale in smaller batches")
    projected = SIZES[size] * ttl / 3600.0 * count
    if projected > budget:
        raise BoatError("budget-exceeded",
                        f"projected {projected:.2f}h exceeds budget {budget:.2f}h",
                        "raise budget_hours in the profile, with approval")
    overage_hours = max(0.0, projected - included_hours_remaining)
    body = {"profile": {"name": profile.get("name", "bob-ephemeral"),
                        "size": size, "ttl_seconds": ttl, "count": count,
                        "budget_hours": budget},
            "included_hours_remaining": included_hours_remaining,
            "projected_hours": round(projected, 4),
            "projected_overage_dollars": round(overage_hours * OVERAGE_PER_HOUR, 4),
            "idempotency_key": idempotency_key}
    body["digest"] = hashlib.sha256(
        json.dumps(body, sort_keys=True).encode()).hexdigest()
    return body

def check_scale(plan_body, consent_digest, overage_approved=False):
    if consent_digest != plan_body["digest"]:
        raise BoatError("plan-digest-stale",
                        "consent was bound to a different plan",
                        "re-plan and re-approve")
    if plan_body["projected_overage_dollars"] > 0 and not overage_approved:
        raise BoatError("budget-exceeded",
                        "plan spends beyond included hours",
                        "approve overage explicitly or shrink the plan")
    return True
