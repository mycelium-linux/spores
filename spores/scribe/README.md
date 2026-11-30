# Scribe Spore

Consumes capture events and writes the durable bundle: VFS files, the
`fungos.transcript/capture@1` record, and an index refresh.

## Input

`scribe.capture.v1` on Unibus, or `ingest --event JSON` for tests. The event may
carry `summary_md`/`actions`; if they are absent, Scribe generates them through
`soil:inference`.

```json
{
  "capture_id": "omi-123",
  "source": "omi",
  "date": "2026-11-19",
  "started_at_ms": 1763500000000,
  "ended_at_ms": 1763503600000,
  "transcript": {
    "text": "full diarized text",
    "words": [{"word": "hello", "start": 0.1, "end": 0.5, "speaker": 1}]
  },
  "summary_md": "# Summary\n...",
  "actions": [
    {"kind": "action", "title": "Send the proposal", "quote": "...", "owner": "avery"}
  ],
  "audio_content_id": "blake3:..."
}
```

`transcript` may also be a JSON string. `transcript_json` is accepted for
compatibility. `body` wrappers are unwrapped.

## Commands

```text
scribe watch [--hold-ms N] [--once] [--limit N] [--model ALIAS] [--no-enrich]
scribe ingest --event '<json>' [--model ALIAS] [--no-enrich]
scribe receive [--once] [--model ALIAS] [--no-enrich]
scribe snapshot
```

`receive` is the host-owned WSS transport: it accepts one bundle, writes the
audio and event through VFS, then runs the same ingest/enrichment path.
`watch` polls `omi.capture.v1`, processes each frame, and advances the Unibus
cursor. `--limit N` bounds one invocation to N frames; `0` (the default) keeps
the resident service unbounded. `--once` processes one page and exits; this is
the test/dev path.

## Output

```
captures/<source>/<date>/<capture_id>/
  transcript.json
  summary.md
  summary.md          # display: Scribe's when available, else Omi's
  summary.omi.md      # Omi's supplied summary, preserved when present
  summary.scribe.md   # Scribe's generated summary, when enrichment ran
  summary.json        # provenance: display source + both content ids
  actions.json        # tasks, feature requests, decisions, commitments
  questions.json      # things to resolve, not tasks
  calendar.json       # calendar candidates, not sent invites
```

The record is `capture/<source>:<capture_id>`, schema
`fungos.transcript/capture@1`, holding content IDs, counts, bundle path,
enrichment status, the model that produced the summary, and the verified index
receipt (`generation`, `entries`, and the required paths).

If inference is unavailable, the transcript is still stored and the record is
`stored_enrichment_pending`; rerun enrichment later without losing the capture.
Scribe keeps Omi's summary and its own summary side by side. `summary.md` is
the display copy: Scribe's when enrichment succeeded, otherwise Omi's. The
Omi text is never overwritten, so a model regression is reversible.
`actions.json`, `questions.json`, and `calendar.json` are separate proposals.
Omi's supplied copies are kept as `*.omi.json` when present.

Actions are things someone should do. Questions are things to resolve, with an
owner/direction and a blocking flag. Calendar entries are candidates for the
calendar inbox: `status` is `hold`, `tentative`, or `confirmed`, and `attendees`
distinguish people present in the capture from people named as invitees. Scribe
never sends an invite and never invents an email; unresolved attendees are left
for the inbox to contact.

After writing, Scribe calls `soil:index.refresh()`, verifies that
`transcript.json` and `summary.md` are present in that generation, then writes
the record. A failed refresh, a not-ready index, or a missing path fails the
ingest before the record can claim success. It then publishes:

- `scribe.capture.stored.v1` with the record key and content IDs.
- `scribe.capture.enriched.v1` with summary/action content IDs, model,
  duration, segment count and speaker count.
- one `scribe.action_item.v1` per extracted action, with a stable
  `action:<source>:<capture>:<index>` id and the action's quote/owner/kind.
- one `scribe.question.v1` per open question.
- one `scribe.calendar_candidate.v1` per calendar candidate.

These events are proposals. Scribe does not create marbles, tasks, calendar
events, or ICS, and does not execute anything. Elmers/JARVIS decide whether an
item deserves a workflow or a marble; the calendar inbox resolves attendees,
time zones, recurrence, and ICS status.

## Grants

`soil:vfs` (stat), `soil:vfs-mut` (write/mkdir), `soil:index` (refresh),
`soil:records` (upsert), `soil:unibus` (poll/publish), `soil:inference`
(summaries and action extraction), `soil:time` (tick), plus the WASI std
runtime. No socket, process, secret, raw filesystem, or wall clock.

## Build

```sh
cargo test
cargo build --target wasm32-wasip2 --release
cp target/wasm32-wasip2/release/scribe_spore.wasm module.wasm
```

The default model alias is `scribe/summarize`. Map it in the host/Bifrost catalog
to the 9B for routine captures and add `scribe/deep` for the 65B escalation.

## Transcript retrieval

Scribe UI searches the existing `soil:index`; it does not build a second
transcript index. Search results carry the exact capture bundle, transcript
content id, index generation and up to three speaker/timestamp matches with a
bounded quote. `mode=semantic` asks the host for embedding retrieval; if the
host has no embedding provider the response says so and falls back to
full-text. A result opens the transcript at the matching turn and highlights
it. The static Files surface previews the same `transcript.json` as
speaker/time turns and links to the Scribe capture. Desktop scoping is still
the ACL boundary; no per-user web ACL is claimed.

The pure event/path/count/transcript mapping is unit-tested. End-to-end execution needs a
host composition that links VFS, VFS mutation, index, records, and Unibus;
`soil-dev-host` currently links records and Unibus but not VFS.
