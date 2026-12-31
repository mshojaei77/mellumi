# Personal storage and memory

Mellumi keeps personal state on the local filesystem by default in a single
SQLite database using WAL mode. There is no database server, container or cloud
dependency.

- Linux: `~/.local/share/ReActor/reactor.db`
- macOS: `~/Library/Application Support/ReActor/reactor.db`
- Windows: `%LOCALAPPDATA%\ReActor\reactor.db`
- Override with `REACTOR_DATA_DIR`.

The `ReActor` directory and `reactor.db` filename are retained compatibility
paths. Mellumi uses them so existing conversations and settings remain available;
it does not move or rename the database.

The database file is created with mode `0600` where the operating system
supports it. Exports are also written `0600`.

## Data model

### Conversations and messages

- `conversations`: id, optional title, created/updated timestamps.
- `messages`: id, conversation (cascade delete), role (`system`, `user`,
  `assistant`, `tool`), content, provenance JSON, timestamp.
- `messages_fts`: FTS5 index (unicode61) kept current by triggers, including
  updates and deletes. Search returns BM25-ranked snippets.

### Memory

Memory records support five kinds: `fact`, `preference`, `episode`,
`procedure` and `prospective`.

- Provenance: `source`, optional `context`, optional `metadata` JSON.
- Importance and confidence are stored explicitly (0–1).
- `retention_until` can mark a record for expiry; application code is
  responsible for honoring it (scheduler work is a later milestone).
- `deleted_at` supports soft-delete inspection; `delete_memory` performs a hard
  delete and removes the FTS entry.
- Records include created/updated timestamps and `last_retrieved_at` can be
  maintained by future retrieval flows.

### Goals and links

- `goals` stores a title, optional description, status (`active`, `paused`,
  `completed` or `archived`), optional time-zone-qualified target, and timestamps.
- `goal_links` associates a goal with an existing task or conversation. Deleting
  a goal removes its links; deleting a linked conversation does not remove the
  goal.

### Markdown artifacts and app settings

- `artifacts` stores a title and Markdown body, capped at 512,000 UTF-8 bytes.
- `app_settings` stores local preferences such as the assistant name, onboarding
  state, context limits, memory inclusion, and the canonical main conversation ID.
- Personal-store exports include conversations and messages, memories, goals
  and links, artifacts, and app settings. Treat these JSON files as sensitive.

## API (Python)

```python
from reactmcp.personal import PersonalStore

with PersonalStore() as store:
    conversation_id = store.create_conversation("Morning plan")
    store.add_message(conversation_id, "user", "Remind me about the invoice")

    memory_id = store.add_memory(
        "fact",
        "The user is behind on the invoice",
        importance=0.8,
        metadata={"source": "conversation"},
    )
    goal = store.create_goal("Send the invoice")
    store.link_goal(goal["id"], "conversation", conversation_id)
    artifact = store.create_artifact("Invoice notes", "# Invoice\n\nDraft ready.")

    hits = store.search_memories("invoice")
    messages = store.search_conversations("remind")
    export = store.export("backup.json")  # also writes a 0600 JSON file
    store.update_artifact(artifact["id"], title="Reviewed invoice notes")
    store.delete_memory(memory_id)
```

Methods: `create_conversation`, `add_message`, `get_conversation`,
`list_conversations`, `list_messages`, `delete_conversation`,
`search_conversations`, `add_memory`, `list_memories`, `search_memories`,
`update_memory`, `delete_memory`, `clear_memories`, `create_goal`, `get_goal`,
`list_goals`, `update_goal`, `link_goal`, `delete_goal`, `create_artifact`,
`get_artifact`, `list_artifacts`, `update_artifact`, `delete_artifact`,
`get_app_settings`, `update_app_settings`, `export`, `close`.

## Privacy, deletion and retention

- Conversations and memories are local by default. Nothing is transmitted by
  this storage layer.
- `export` is a plain JSON backup and includes conversations and messages, all
  memory rows (including deleted rows' current state, if present), goals and
  links, artifacts, and app settings. Treat export files as sensitive.
- Deletion is explicit. There is no automatic retention job yet; when the
  scheduler is added, `retention_until` should be enforced before inference or
  display.
- The model/agent layer must not persist tool results or secrets into memory
  without user-visible provenance and a reason. Storage itself does not inspect
  content for secrets.

## Current limitations

- Retrieval is lexical (FTS5). Semantic retrieval via `sqlite-vec`/FastEmbed is
  intentionally not enabled until it demonstrates retrieval-quality and
  performance benefits.
- Prospective memories are stored, but scheduling/delivery is not implemented.
- No encryption at rest beyond OS permissions. Full-disk or OS-native encrypted
  storage is the user's responsibility unless a future version adds a vault.
- Concurrent access is supported for a single user via WAL and a locking write
  path; the store is not designed as a shared multi-user server.
