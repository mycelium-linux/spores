# VFS-native agent and Scribe transcripts

Status: design only, 2026-12-05. No production change, no new store, no new
listener, and no change to the existing agent screenshot/attachment path.

## Audit: what is already canonical

- `fungos-vfs` sessions already keep every turn's text, tool arguments, results
  and attachments as content-addressed payloads; `session.json` is a small
  pointer record. `to_markdown` and `Transcript::sync` are generated views, not
  a second store.
- Theseus already writes `agents/<conversation>/thread.json` and immutable
  `events/<seq>-<kind>-<at>.json` files, and the new turn manifest at
  `agents/<conversation>/turns/<seq>/manifest.json` names the event and content
  payload by CID.
- PR #97 keeps agent image attachments in an immutable manifest at
  `artifacts/transcripts/<session>/attachments.json` and retrieves exact bytes
  through authorized `vfs_get`; the agent image implementation must not change.
- PR #98 adds the canonical agent thread page and immutable per-turn refs.
- Scribe already owns a bundle under
  `captures/<source>/<date>/<capture_id>/`, with `transcript.json`,
  `summary*.md/json`, `actions.json`, `questions.json`, `calendar.json`,
  `speakers.json`, `speaker_overrides.json`, `transcript.clean.json`, and the
  `audio_content_id` on `fungos.transcript/capture@1`.
- Scribe corrections currently rewrite `speakers.json`/`actions.json`; the raw
  transcript and audio are already immutable VFS objects. The `capture@1`
  record indexes the bundle. Scribe's action/question/calendar outputs are
  proposals; they do not create Marbles tasks.

## Shared contract: artifact references, not a shared turn schema

The reuse point is a **typed artifact reference**, not an agent turn record.
Agent and speech manifests may have different subject schemas and different
renderers while sharing this ref shape:

```json
{
  "role": "input | assistant | tool.arguments | tool.result | screenshot | audio | transcript | summary | actions | questions | calendar | patch | receipt | correction",
  "path": "ordinary VFS path",
  "content_id": "blake3:...",
  "media_type": "text/plain; charset=utf-8",
  "size": 1234,
  "sha256": "optional second integrity witness",
  "time": { "start_ms": 0, "end_ms": 0 },
  "dimensions": { "width": 0, "height": 0 },
  "metadata": {}
}
```

`content_id` is mandatory. `path` makes the reference a normal VFS object.
`sha256` is optional and only a cross-check; it does not replace the VFS CID.
No ref may contain raw credential material, provider secrets, or hidden
reasoning.

A manifest envelope may carry these refs:

```json
{
  "schema": "fungos.vfs.artifact-manifest.v1",
  "kind": "theseus.turn | scribe.capture",
  "id": "stable subject id",
  "parent": "optional causal parent",
  "status": "complete | pending | partial",
  "refs": [],
  "provenance": {},
  "index": {}
}
```

The envelope is deliberately not required for agent turns. Existing
`fungos.thread.turn.v1` remains valid; its `refs` already use the same roles
and CID fields. Scribe is not forced into `fungos.thread.turn.v1`.

## Scribe manifest

Add one sidecar beside the existing bundle; do not move or rewrite the bundle:

```text
captures/<source>/<date>/<capture_id>/
  manifest.json                 # fungos.vfs.artifact-manifest.v1, kind=scribe.capture
  transcript.json               # immutable raw transcript; role=transcript
  audio.<ext> / audio ref       # immutable audio; role=audio, audio_content_id
  summary.md / summary.*.md
  summary.json
  actions.json
  questions.json
  calendar.json
  speakers.json                 # compatibility/display projection
  corrections/head.json         # append-only correction head, CAS
  corrections/speaker/<label>/<revision>.json
  corrections/segment/<segment_id>/<revision>.json
  segments/index.json           # derived segment index, optional but recommended
  transcript.md                 # generated Markdown projection, never authority
```

`manifest.json` refs the raw transcript, audio, summaries, actions, questions,
calendar and correction head. `capture@1` remains the Records index and carries
the same content ids; it is not replaced by the manifest.

### Segment index for timestamped speech

The index references the immutable transcript blob instead of copying it:

```json
{
  "schema": "fungos.transcript.segment-index.v1",
  "capture_id": "omi-123",
  "transcript": { "path": "captures/.../transcript.json", "content_id": "blake3:..." },
  "segments": [
    {
      "id": "seg-0007",
      "start_ms": 12340,
      "end_ms": 15820,
      "speaker": "SPEAKER_01",
      "text": { "content_id": "blake3:...", "selector": "segments[7]" },
      "audio": { "content_id": "blake3:...", "start_ms": 12340, "end_ms": 15820 },
      "correction_ref": "captures/.../corrections/segment/seg-0007/0003.json",
      "status": "complete"
    }
  ]
}
```

`selector` is a JSON Pointer or equivalent stable index into the pinned
transcript CID. There is no second copy of the transcript and appending a
correction does not rewrite the raw transcript or the index.

### Corrections are append-only, separate from raw evidence

A correction is a new immutable VFS object:

```json
{
  "schema": "fungos.transcript.correction.v1",
  "subject": { "kind": "segment | speaker", "id": "seg-0007" },
  "revision": 3,
  "base": { "content_id": "blake3:...", "selector": "segments[7]" },
  "patch": { "text": "corrected words", "speaker": "SPEAKER_02" },
  "author": "avery@fpl.dev",
  "at_ms": 1796500000000,
  "reason": "manual speaker/word correction"
}
```

`corrections/head.json` holds the current revision and refs, written with VFS
version CAS. A stale head is a conflict, not an overwrite. `speakers.json` and
`transcript.clean.json` remain derived display projections for existing Scribe
UI and can be regenerated from raw transcript + correction head.

Audio stays exactly `audio_content_id`; the manifest ref names MIME, size,
duration, sample rate/channels when known, and the capture/session id. No raw
secret or provider credential is stored in the bundle or manifest.

## Projection

One typed projection layer can render both subjects without sharing a schema:

```text
manifest kind=theseus.turn  -> agent transcript page
  refs input/assistant/tool/screenshot/patch/receipt
  PR #97 attachment manifest -> image block/resource link

manifest kind=scribe.capture -> Scribe capture page
  transcript + segment index + correction head
  audio ref -> authorized audio retrieval
  summary/actions/questions/calendar refs -> typed cards
```

The projection returns refs first; bytes are fetched only through the
authorized VFS/Records path. Agent images keep their existing
`transcript_attachments` + `vfs_get` behavior. Scribe audio/transcript bytes use
the same authorized retrieval primitive, with its own MIME allowlist and
duration/size bounds.

Markdown is always generated from the manifest/index, never written as the
source of truth. A re-projection of an unchanged capture must write no bytes.

## Status, crash and replay

- Raw transcript/audio refs are written before `manifest.json`.
- `manifest.json` is written before `capture@1` is marked `stored`.
- A crash before the record/manifest leaves `status: partial` or the existing
  `stored_enrichment_pending`; it must not claim a complete capture.
- `thread.json` head advances only after the agent turn manifest; Scribe's
  correction head advances only after the correction object is durable.
- Replay reads ordinary VFS paths and CIDs; restart, hydration and replica
  fetch use the existing VFS path. No transcript-specific database.
- Retention/GC roots: pin raw transcript, audio and correction head; derived
  summaries, clean transcripts, Markdown and indexes are GC-eligible. Per-capture
  retention policy belongs with the existing VFS pin/lease/evict controls.

## Ownership and migration

- **VFS owner:** keep the ref shape and generic manifest envelope as data; add
  content-id hydration/readback if a cold transcript references a placeholder.
  Do not add a transcript store.
- **Scribe owner:** P2 bundle writer writes `manifest.json` and
  `segments/index.json` beside the existing immutable files; P6 audio tools
  append correction objects rather than rewriting raw audio/transcript.
- **Marbles owner:** `scribe.action_item.v1` remains a proposal. No automatic
  task creation; an explicit consumer may create/update a Marble after its
  normal approval policy.
- **Theseus owner:** keep `fungos.thread.turn.v1`; adopt common ref roles
  additively. Preserve PR #97 image attachment paths and `vfs_get`.

## Non-goals

- No shared agent-turn schema for speech.
- No new capture/transcript database, index store, or auth store.
- No public presigned URL, raw credential, provider secret, or hidden reasoning.
- No production route, listener, deployment, or connector reauthorization.
