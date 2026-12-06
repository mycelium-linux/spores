# Project focus policy

Opt-in, pure Soil hysteresis for Canvas project focus. It has no host imports,
clock, listener, or storage; callers pass monotonic timestamps.

```soil
(policy/request state "studio" now)
(policy/activity state now)
(policy/tick state now)
(policy/freeze state)
(policy/resume state)
(policy/pin state "studio")
```

The policy coalesces rapid requests, applies a pending switch only after a
debounce window, pins one project, and freezes all changes. It does not score
projects, model multiple monitors, or own rendering.

This is a source-only Spore prototype. It is not installed or enabled by
default; the host must opt in explicitly.
