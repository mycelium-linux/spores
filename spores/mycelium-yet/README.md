# Are We Mycelium Yet?

A Soil-backed answer to the question, built from **canonical Marbles task IDs**
and the internal views that already exist. It is not a status narrative and it
does not turn an open task, a merged PR, or an optimistic description into a
yes.

```text
canonical Marbles tasks ──┐
Loam status ──────────────┼──▶ mycelium-yet (Rust, pure) ──▶ snapshot.lua
VFS roots ────────────────┤                                      │
fleet status ─────────────┘                              ui/yet.lua (Soil)
                                                                  │
                                                        spore-serve / Canvas
```

## The rule

Each row names a real task and book. The projection is deterministic: the input
carries `captured`, and nothing reads a clock, socket, file or environment after
that.

| State | Rule |
|---|---|
| `evidence` | the canonical task has a non-empty `evidence` array |
| `unknown` | no task mapping, or no evidence records |
| `regression` | the task is explicitly `blocked`/`regressed`, or the input marks `blocked`/`regression` |

`review` is **not** a yes. A task description may contain a URL or a receipt and
still be `unknown` until it is in the task's evidence records. That is deliberate:
the artifact shows what the tracker can audit, not what a human can remember.

The verdict is derived, never written by hand:

- any regression → `REGRESSION`
- zero unknown, at least one claim → `YES`
- otherwise → `NOT YET`
- no claims → `UNKNOWN`

## Canonical mapping

`examples/input.json` maps the claims to these real records:

| Claim family | Canonical task | Book |
|---|---|---|
| peers / DERP ingress | `shared-infra-223j` | `fpl/avery/marbles` |
| scoped machine enrollment | `shared-infra-4n9.3` | `fpl/avery/marbles` |
| edge actor key custody | `mycelium-ya35` | `personal/avery/marbles` |
| CA recovery | `mycelium-a796` | `personal/avery/marbles` |
| VFS store/sync | `SOIL-4aqx` | `personal/avery/marbles` |
| VFS durability | `SOIL-szha` | `personal/avery/marbles` |
| Marbles tracking | `SOIL-i55w` | `personal/avery/marbles` |
| persistent Theseus Director | `theseus-on-loam-p1-director` | `personal/avery/marbles` |
| native VFS sync evidence | `fpl-vfs-native-sync-evidence` | `fpl/avery/marbles` |
| Soil inference provider | `theseus-on-loam-0037` | `personal/avery/marbles` |
| Soil process provider | `theseus-on-loam-0038` | `personal/avery/marbles` |
| deployment drift | `shared-infra-9tn` | `fpl/avery/marbles` |

`tools/capture.sh` refreshes the status, title and evidence fields from `mb` and
refreshes the Loam/VFS/fleet facts. It fails if a mapped task is missing; it does
not fill a hole with a guess.

## Run

```sh
cargo run -p spore-mycelium-yet --bin mycelium-yet -- \
  --input spores/mycelium-yet/examples/input.json \
  > spores/mycelium-yet/examples/snapshot.lua

# inspect the projection without Lua
cargo run -p spore-mycelium-yet --bin mycelium-yet -- \
  --input spores/mycelium-yet/examples/input.json --json
```

Serve the same Lua view through the existing generic host, on loopback only:

```sh
cargo build -p spore-serve
target/debug/spore-serve \
  --root spores/mycelium-yet \
  --view ui/yet.lua \
  --snapshot spores/mycelium-yet/examples/snapshot.lua \
  --sdk . \
  --bind 127.0.0.1:8806
```

Open `http://127.0.0.1:8806/` (or `/readiness/`, the historical readiness.myc path). This is a local internal smoke, not a gateway
route and not a public ingress. A `yet.myc` name needs a separate reviewed
gateway route/access decision; do not add one as part of this artifact.

## Tests

```sh
cargo test -p spore-mycelium-yet
cd spores/mycelium-yet && lua tests/ui_fixture.lua
```

The Rust tests cover the classification rules, missing canonical mapping,
explicit regression precedence, deterministic counts/verdict, and Lua escaping.
The Lua fixture checks the real snapshot renders the canonical task IDs, the
verdict, the evidence/unknown/regression cards, no off-surface primitives, and
the existing 256-primitive wall budget.

## Boundaries

- **Read-only.** No records writes, no task mutation, no PR/status change.
- **No new source of truth.** Marbles remains the tracker; Loam/VFS/fleet facts
  are copied into the input by `capture.sh`, not reimplemented.
- **No inference.** A missing task or missing evidence is `unknown`, never a
  green row.
- **No public page.** Loopback smoke only until review, CI and the access gate
  are satisfied.
- **No macOS packaging or Alpha work.** This artifact answers the Mycelium
  question from the existing internal views.

## Known gaps

- Evidence is only what the canonical task's `evidence` array contains. A
  description-only receipt is visible in the task but remains `unknown` here.
- `capture.sh` is a host-side convenience; the committed snapshot is the
  deterministic artifact.
- The `yet.myc` route and any gateway certificate change are deliberately not
  part of this PR.
