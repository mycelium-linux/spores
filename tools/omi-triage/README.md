# omi-triage

Durable embeddings-backed queue for Omi conversations, action items, and
memories.

The queue is the source of truth. Obsidian is a projection. Re-rendering a note
cannot lose an idea; every observation also appends to `events.jsonl`.

## Why this exists

Omi gives us a stream of conversations and a sparse action-item feed. A chat
session is not a durable place to keep ideas. This tool:

- pulls Omi directly over its MCP endpoint;
- creates stable ids (`triage/<source>:<source_id>`);
- embeds every item with `text-embedding-3-small`;
- suppresses exact and near-duplicate re-captures;
- writes one Obsidian note per item plus a grouped `Triage/Inbox.md`;
- stores `decision: undecided|yes|defer|no` in the note frontmatter and imports
  it back into the queue;
- matches tasks against Gmail threads and meetings against Google Calendar,
  through the local Workspace MCP.

The queue lives at:

```text
~/.local/share/fungos/triage/queue.json
~/.local/share/fungos/triage/events.jsonl
```

The Obsidian projection lives at:

```text
<vault>/Triage/Inbox.md
<vault>/Triage/Items/<slug>-<hash>.md
```

## Commands

```sh
omi-triage all                    # fetch, embed, reconcile, sync decisions, render
omi-triage fetch                  # Omi conversations + actions + memories
omi-triage ingest --cards F --actions F --memories F
omi-triage reindex                # retry any failed embeddings
omi-triage reconcile --days 45    # Gmail + Calendar evidence
omi-triage render                 # queue -> Obsidian
omi-triage sync                   # Obsidian decision: -> queue
omi-triage list [--kind K] [--decision D]
omi-triage decide ID yes|defer|no
omi-triage search "semantic idea query"
omi-triage stats
```

`search` embeds the query and ranks the whole queue. It is the escape hatch when
the folder view hides something.

## Decision contract

Every item starts `undecided`. The user decides:

```yaml
decision: yes   # accepted; destination worker may act
decision: defer # keep, do not act now
decision: no    # rejected; remains in history
```

The tool never sends mail, creates calendar events, or spends on a destination.
It only records the decision. Destination workers own side effects and approval.

## Reconciliation

`reconcile` pulls recent Gmail threads and Google Calendar events, embeds them,
and attaches evidence to queue items. Evidence is advisory:

```text
reality_state: scheduled | past | seen | unknown
```

Task titles are also searched directly in Gmail, because "Prepare article demo"
does not look semantically like "Re: Article Parts Introduction — Drone Parts".
No evidence automatically marks an item done.

## Configuration

Read from environment when present:

```text
TRIAGE_HOME       queue directory
TRIAGE_VAULT      Obsidian vault
OPENCODE_API_KEY  embeddings key; otherwise ~/.pi/agent/auth.json
SOIL_EMBEDDING_URL / SOIL_EMBEDDING_MODEL
OMI_MCP_URL       default https://api.omi.me/v1/mcp
GWS_MCP_URL       default http://127.0.0.1:18808/mcp
```

MCP auth headers are read from the host-owned files:

```text
~/.config/omi/omi-mcp-header
~/.config/google-workspace-mcp/auth-header
```

## Scheduling

`omi-triage all` is safe to run repeatedly. A launchd job at
`~/Library/LaunchAgents/dev.fungos.omi-triage.plist` runs it every six hours and
at login.

Logs:

```text
/tmp/omi-triage.log
/tmp/omi-triage.err
```
