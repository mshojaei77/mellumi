"""Local-first persistence for conversations, messages and personal memory.

The store is a single embedded SQLite database (WAL, foreign keys, FTS5 for
lexical search). It requires no server, container or cloud account. All state
stays on the local filesystem by default; ``REACTOR_DATA_DIR`` overrides the
location.
"""

from __future__ import annotations

import json
import os
import sqlite3
import sys
import threading
import uuid
from collections.abc import Iterator
from contextlib import contextmanager, suppress
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

MessageRole = Literal["system", "user", "assistant", "tool"]
MemoryKind = Literal["fact", "preference", "episode", "procedure", "prospective"]

_SCHEMA_VERSION = 3
_MAX_CONTENT_CHARS = 2_000_000
_MESSAGE_ROLES: tuple[str, ...] = ("system", "user", "assistant", "tool")
_MEMORY_KINDS: tuple[str, ...] = (
    "fact",
    "preference",
    "episode",
    "procedure",
    "prospective",
)

_SCHEMA = """
CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('system', 'user', 'assistant', 'tool')),
    content TEXT NOT NULL,
    provenance TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation
    ON messages (conversation_id, created_at);

CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
    message_id UNINDEXED,
    content,
    tokenize = 'unicode61'
);

CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
    INSERT INTO messages_fts (rowid, message_id, content)
    VALUES (new.rowid, new.id, new.content);
END;

CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
    DELETE FROM messages_fts WHERE rowid = old.rowid;
END;

CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE ON messages BEGIN
    UPDATE messages_fts SET content = new.content WHERE rowid = old.rowid;
END;

CREATE TABLE IF NOT EXISTS memories (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (
        kind IN ('fact', 'preference', 'episode', 'procedure', 'prospective')
    ),
    content TEXT NOT NULL,
    context TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'user',
    importance REAL NOT NULL DEFAULT 0.5 CHECK (importance BETWEEN 0 AND 1),
    confidence REAL NOT NULL DEFAULT 1.0 CHECK (confidence BETWEEN 0 AND 1),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_retrieved_at TEXT,
    retention_until TEXT,
    deleted_at TEXT,
    metadata TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_memories_kind
    ON memories (kind, deleted_at);

CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
    memory_id UNINDEXED,
    content,
    context,
    tokenize = 'unicode61'
);

CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
    INSERT INTO memories_fts (rowid, memory_id, content, context)
    VALUES (new.rowid, new.id, new.content, new.context);
END;

CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
    DELETE FROM memories_fts WHERE rowid = old.rowid;
END;

CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE ON memories BEGIN
    UPDATE memories_fts
       SET content = new.content, context = new.context
     WHERE rowid = old.rowid;
END;

CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

"""


def utcnow() -> str:
    """Return an ISO-8601 UTC timestamp with second precision."""
    return datetime.now(UTC).isoformat(timespec="seconds")


def iso_utc(value: datetime) -> str:
    """Serialize a datetime as a canonical UTC ISO-8601 string."""
    return value.astimezone(UTC).isoformat(timespec="seconds")


def default_data_dir() -> Path:
    """Return the local state directory (override with REACTOR_DATA_DIR)."""
    override = os.environ.get("REACTOR_DATA_DIR")
    if override:
        return Path(override).expanduser()
    if os.name == "nt":
        base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
        return Path(base) / "ReActor"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "ReActor"
    return Path.home() / ".local" / "share" / "ReActor"


def default_db_path() -> Path:
    return default_data_dir() / "reactor.db"


def _new_id() -> str:
    return uuid.uuid4().hex


def _parse_json(value: str, default: Any) -> Any:
    try:
        return json.loads(value)
    except (json.JSONDecodeError, TypeError):
        return default


def _fts_query(raw: str) -> str | None:
    """Build a safe AND query from user terms (each term is a quoted literal)."""
    terms = raw.split()
    if not terms:
        return None
    return " AND ".join(f'"{term.replace(chr(34), chr(34) * 2)}"' for term in terms)


class PersonalStore:
    """SQLite persistence for conversations and memory.

    The connection is shared and serialised with a lock. SQLite WAL allows
    concurrent readers from other processes while writers remain serialized,
    which is appropriate for a single-user desktop application.
    """

    def __init__(self, path: str | Path | None = None) -> None:
        self.path = Path(path).expanduser() if path is not None else default_db_path()
        self._lock = threading.RLock()
        self._conn = self._open_for(self.path)
        self._migrate()

    @staticmethod
    def _open_for(path: Path) -> sqlite3.Connection:
        path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(str(path), check_same_thread=False)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("PRAGMA busy_timeout=5000")
        connection.execute("PRAGMA synchronous=NORMAL")
        # Personal data should not be group/world-readable where the OS allows it.
        with suppress(OSError):
            path.chmod(0o600)
        return connection

    def _migrate(self) -> None:
        with self._lock:
            version = int(self._conn.execute("PRAGMA user_version").fetchone()[0])
            if version == _SCHEMA_VERSION:
                return
            if version == 0:
                self._conn.executescript(_SCHEMA)
                self._create_approval_schema()
                self._conn.execute(f"PRAGMA user_version = {_SCHEMA_VERSION}")
                return
            if version == 1:
                with self._conn:
                    self._conn.execute(
                        "CREATE TABLE IF NOT EXISTS app_settings ("
                        "key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)"
                    )
                    self._create_approval_schema()
                    self._conn.execute(f"PRAGMA user_version = {_SCHEMA_VERSION}")
                return
            if version == 2:
                with self._conn:
                    self._create_approval_schema()
                    self._conn.execute(f"PRAGMA user_version = {_SCHEMA_VERSION}")
                return
            if version != _SCHEMA_VERSION:
                raise RuntimeError(
                    f"Database schema {version} is not compatible with this build "
                    f"(expected {_SCHEMA_VERSION})"
                )

    def _create_approval_schema(self) -> None:
        self._conn.execute(
            "CREATE TABLE IF NOT EXISTS approval_requests ("
            "request_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, run_id TEXT NOT NULL, "
            "operation_fingerprint TEXT NOT NULL, policy_revision TEXT NOT NULL, "
            "preview TEXT NOT NULL, "
            "state TEXT NOT NULL CHECK (state IN ('pending', 'approved', 'denied', 'expired')), "
            "created_at TEXT NOT NULL, expires_at TEXT NOT NULL, resolved_at TEXT)"
        )
        self._conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_approval_requests_owner_state "
            "ON approval_requests (owner_id, state, expires_at)"
        )

    @contextmanager
    def _transaction(self) -> Iterator[sqlite3.Connection]:
        with self._lock:
            try:
                yield self._conn
                self._conn.commit()
            except Exception:
                self._conn.rollback()
                raise

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def get_app_settings(self) -> dict[str, Any]:
        with self._lock:
            rows = self._conn.execute("SELECT key, value FROM app_settings").fetchall()
        return {row["key"]: _parse_json(row["value"], None) for row in rows}

    def update_app_settings(self, values: dict[str, Any]) -> None:
        if not values:
            return
        now = utcnow()
        with self._transaction() as conn:
            conn.executemany(
                "INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value, "
                "updated_at = excluded.updated_at",
                [
                    (key, json.dumps(value, ensure_ascii=False), now)
                    for key, value in values.items()
                ],
            )

    def create_approval_request(
        self,
        *,
        request_id: str,
        owner_id: str,
        run_id: str,
        operation_fingerprint: str,
        policy_revision: str,
        preview: dict[str, Any],
        created_at: str,
        expires_at: str,
    ) -> None:
        for field_name, value, max_chars in (
            ("request_id", request_id, 128),
            ("owner_id", owner_id, 128),
            ("run_id", run_id, 128),
            ("operation_fingerprint", operation_fingerprint, 128),
            ("policy_revision", policy_revision, 128),
            ("created_at", created_at, 64),
            ("expires_at", expires_at, 64),
        ):
            if not isinstance(value, str) or not value or len(value) > max_chars:
                raise ValueError(f"{field_name} must be a non-empty bounded string")
        if not isinstance(preview, dict):
            raise ValueError("approval preview must be an object")
        preview_json = json.dumps(
            preview, ensure_ascii=False, separators=(",", ":"), allow_nan=False
        )
        if len(preview_json.encode("utf-8")) > 32_768:
            raise ValueError("approval preview exceeds the maximum size")
        with self._transaction() as conn:
            conn.execute(
                "INSERT INTO approval_requests "
                "(request_id, owner_id, run_id, operation_fingerprint, policy_revision, "
                "preview, state, created_at, expires_at) "
                "VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)",
                (
                    request_id,
                    owner_id,
                    run_id,
                    operation_fingerprint,
                    policy_revision,
                    preview_json,
                    created_at,
                    expires_at,
                ),
            )

    def resolve_approval_request(
        self,
        *,
        request_id: str,
        owner_id: str,
        approved: bool,
        now: str,
        operation_fingerprint: str,
        policy_revision: str,
    ) -> dict[str, Any] | None:
        if not isinstance(approved, bool):
            raise ValueError("approval decision must be a boolean")
        with self._transaction() as conn:
            row = conn.execute(
                "SELECT * FROM approval_requests "
                "WHERE request_id = ? AND owner_id = ? "
                "AND operation_fingerprint = ? AND policy_revision = ?",
                (request_id, owner_id, operation_fingerprint, policy_revision),
            ).fetchone()
            if row is None:
                return None
            if row["state"] == "pending":
                state = (
                    "expired"
                    if row["expires_at"] <= now
                    else ("approved" if approved else "denied")
                )
                conn.execute(
                    "UPDATE approval_requests SET state = ?, resolved_at = ? "
                    "WHERE request_id = ? AND owner_id = ? "
                    "AND operation_fingerprint = ? AND policy_revision = ? "
                    "AND state = 'pending'",
                    (state, now, request_id, owner_id, operation_fingerprint, policy_revision),
                )
                row = conn.execute(
                    "SELECT * FROM approval_requests "
                    "WHERE request_id = ? AND owner_id = ? "
                    "AND operation_fingerprint = ? AND policy_revision = ?",
                    (request_id, owner_id, operation_fingerprint, policy_revision),
                ).fetchone()
            return self._approval_record(row)

    def expire_unresolved_approval_requests(self) -> int:
        now = utcnow()
        with self._transaction() as conn:
            cursor = conn.execute(
                "UPDATE approval_requests SET state = 'expired', resolved_at = ? "
                "WHERE state = 'pending'",
                (now,),
            )
            return cursor.rowcount

    @staticmethod
    def _approval_record(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "request_id": row["request_id"],
            "run_id": row["run_id"],
            "operation_fingerprint": row["operation_fingerprint"],
            "policy_revision": row["policy_revision"],
            "preview": _parse_json(row["preview"], {}),
            "state": row["state"],
            "created_at": row["created_at"],
            "expires_at": row["expires_at"],
            "resolved_at": row["resolved_at"],
        }

    def __enter__(self) -> PersonalStore:
        return self

    def __exit__(self, *exc_info: object) -> None:
        self.close()

    # ------------------------------------------------------------------
    # Conversations and messages
    # ------------------------------------------------------------------
    def create_conversation(self, title: str | None = None) -> str:
        clean_title = (title or "").strip()
        if len(clean_title) > 160:
            raise ValueError("conversation title must be at most 160 characters")
        conversation_id = _new_id()
        now = utcnow()
        with self._transaction() as conn:
            conn.execute(
                "INSERT INTO conversations (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)",
                (conversation_id, clean_title, now, now),
            )
        return conversation_id

    def rename_conversation(self, conversation_id: str, title: str) -> bool:
        clean_title = title.strip()
        if not clean_title:
            raise ValueError("conversation title must not be empty")
        if len(clean_title) > 160:
            raise ValueError("conversation title must be at most 160 characters")
        with self._transaction() as conn:
            cursor = conn.execute(
                "UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?",
                (clean_title, utcnow(), conversation_id),
            )
            return cursor.rowcount > 0

    def add_message(
        self,
        conversation_id: str,
        role: MessageRole,
        content: str,
        provenance: dict[str, Any] | None = None,
    ) -> str:
        if role not in _MESSAGE_ROLES:
            raise ValueError(f"invalid message role: {role!r}")
        if not isinstance(content, str) or not content.strip():
            raise ValueError("message content must be a non-empty string")
        if len(content) > _MAX_CONTENT_CHARS:
            raise ValueError("message content is too large")
        with self._transaction() as conn:
            exists = conn.execute(
                "SELECT 1 FROM conversations WHERE id = ?", (conversation_id,)
            ).fetchone()
            if exists is None:
                raise ValueError(f"unknown conversation: {conversation_id}")
            message_id = _new_id()
            now = utcnow()
            conn.execute(
                "INSERT INTO messages "
                "(id, conversation_id, role, content, provenance, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (
                    message_id,
                    conversation_id,
                    role,
                    content,
                    json.dumps(provenance or {}, ensure_ascii=False),
                    now,
                ),
            )
            conn.execute(
                "UPDATE conversations SET updated_at = ? WHERE id = ?",
                (now, conversation_id),
            )
        return message_id

    def update_message_provenance(self, message_id: str, updates: dict[str, Any]) -> bool:
        """Merge lifecycle metadata into a message without changing its content."""
        with self._transaction() as conn:
            row = conn.execute(
                "SELECT provenance FROM messages WHERE id = ?", (message_id,)
            ).fetchone()
            if row is None:
                return False
            provenance = _parse_json(row["provenance"], {})
            if not isinstance(provenance, dict):
                provenance = {}
            provenance.update(updates)
            conn.execute(
                "UPDATE messages SET provenance = ? WHERE id = ?",
                (json.dumps(provenance, ensure_ascii=False), message_id),
            )
        return True

    def interrupt_in_progress_turns(self) -> int:
        """Recover user turns left active by a process that did not shut down cleanly."""
        interrupted = 0
        with self._transaction() as conn:
            rows = conn.execute(
                "SELECT id, provenance FROM messages WHERE role = 'user'"
            ).fetchall()
            for row in rows:
                provenance = _parse_json(row["provenance"], {})
                if not isinstance(provenance, dict) or provenance.get("status") != "in_progress":
                    continue
                provenance["status"] = "interrupted"
                conn.execute(
                    "UPDATE messages SET provenance = ? WHERE id = ?",
                    (json.dumps(provenance, ensure_ascii=False), row["id"]),
                )
                interrupted += 1
        return interrupted

    def get_conversation(self, conversation_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT c.id, c.title, c.created_at, c.updated_at, "
                "(SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) "
                "AS message_count "
                "FROM conversations c WHERE c.id = ?",
                (conversation_id,),
            ).fetchone()
        return None if row is None else dict(row)

    def list_conversations(self, limit: int = 50) -> list[dict[str, Any]]:
        if limit < 1:
            raise ValueError("limit must be >= 1")
        with self._lock:
            rows = self._conn.execute(
                "SELECT c.id, c.title, c.created_at, c.updated_at, "
                "(SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) "
                "AS message_count, "
                "(SELECT m2.content FROM messages m2 "
                " WHERE m2.conversation_id = c.id "
                " ORDER BY m2.created_at DESC, m2.rowid DESC LIMIT 1) AS last_message "
                "FROM conversations c ORDER BY c.updated_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
        return [dict(row) for row in rows]

    def list_messages(self, conversation_id: str, limit: int = 100) -> list[dict[str, Any]]:
        if limit < 1:
            raise ValueError("limit must be >= 1")
        with self._lock:
            rows = self._conn.execute(
                "SELECT id, conversation_id, role, content, provenance, created_at "
                "FROM messages WHERE conversation_id = ? "
                "ORDER BY created_at DESC, rowid DESC LIMIT ?",
                (conversation_id, limit),
            ).fetchall()
        messages = [dict(row) for row in rows]
        for message in messages:
            message["provenance"] = _parse_json(message["provenance"], {})
        messages.reverse()
        return messages

    def delete_conversation(self, conversation_id: str) -> bool:
        with self._transaction() as conn:
            exists = conn.execute(
                "SELECT 1 FROM conversations WHERE id = ?", (conversation_id,)
            ).fetchone()
            if exists is None:
                return False
            conn.execute("DELETE FROM messages WHERE conversation_id = ?", (conversation_id,))
            cursor = conn.execute("DELETE FROM conversations WHERE id = ?", (conversation_id,))
            return cursor.rowcount > 0

    def search_conversations(self, query: str, limit: int = 20) -> list[dict[str, Any]]:
        if limit < 1:
            raise ValueError("limit must be >= 1")
        match = _fts_query(query)
        if match is None:
            return []
        with self._lock:
            rows = self._conn.execute(
                "SELECT m.id AS message_id, m.conversation_id, c.title, "
                "m.role, m.content, m.created_at, "
                "snippet(messages_fts, 1, '[', ']', '...', 12) AS snippet "
                "FROM messages_fts "
                "JOIN messages m ON m.rowid = messages_fts.rowid "
                "JOIN conversations c ON c.id = m.conversation_id "
                "WHERE messages_fts MATCH ? "
                "ORDER BY bm25(messages_fts) LIMIT ?",
                (match, limit),
            ).fetchall()
        return [dict(row) for row in rows]

    # ------------------------------------------------------------------
    # Memory
    # ------------------------------------------------------------------
    def add_memory(
        self,
        kind: MemoryKind,
        content: str,
        *,
        context: str = "",
        source: str = "user",
        importance: float = 0.5,
        confidence: float = 1.0,
        retention_until: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> str:
        if kind not in _MEMORY_KINDS:
            raise ValueError(f"invalid memory kind: {kind!r}")
        if not isinstance(content, str) or not content.strip():
            raise ValueError("memory content must be a non-empty string")
        if len(content) > _MAX_CONTENT_CHARS:
            raise ValueError("memory content is too large")
        if not 0.0 <= importance <= 1.0:
            raise ValueError("importance must be between 0 and 1")
        if not 0.0 <= confidence <= 1.0:
            raise ValueError("confidence must be between 0 and 1")
        memory_id = _new_id()
        now = utcnow()
        with self._transaction() as conn:
            conn.execute(
                "INSERT INTO memories "
                "(id, kind, content, context, source, importance, confidence, "
                " created_at, updated_at, metadata) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    memory_id,
                    kind,
                    content,
                    context,
                    source,
                    importance,
                    confidence,
                    now,
                    now,
                    json.dumps(metadata or {}, ensure_ascii=False),
                ),
            )
        return memory_id

    def _memory_row_to_dict(self, row: sqlite3.Row | dict[str, Any]) -> dict[str, Any]:
        item = dict(row)
        item["metadata"] = _parse_json(item.get("metadata", "{}"), {})
        return item

    def list_memories(
        self, kind: MemoryKind | None = None, limit: int = 50
    ) -> list[dict[str, Any]]:
        if limit < 1:
            raise ValueError("limit must be >= 1")
        sql = "SELECT * FROM memories WHERE deleted_at IS NULL"
        params: list[Any] = []
        if kind is not None:
            if kind not in _MEMORY_KINDS:
                raise ValueError(f"invalid memory kind: {kind!r}")
            sql += " AND kind = ?"
            params.append(kind)
        sql += " ORDER BY importance DESC, updated_at DESC LIMIT ?"
        params.append(limit)
        with self._lock:
            rows = self._conn.execute(sql, params).fetchall()
        return [self._memory_row_to_dict(row) for row in rows]

    def search_memories(
        self, query: str, limit: int = 10, kind: MemoryKind | None = None
    ) -> list[dict[str, Any]]:
        if limit < 1:
            raise ValueError("limit must be >= 1")
        if kind is not None and kind not in _MEMORY_KINDS:
            raise ValueError(f"invalid memory kind: {kind!r}")
        match = _fts_query(query)
        if match is None:
            return []
        sql = (
            "SELECT m.* FROM memories_fts "
            "JOIN memories m ON m.rowid = memories_fts.rowid "
            "WHERE memories_fts MATCH ? AND m.deleted_at IS NULL"
        )
        params: list[Any] = [match]
        if kind is not None:
            sql += " AND m.kind = ?"
            params.append(kind)
        sql += " ORDER BY bm25(memories_fts), m.importance DESC LIMIT ?"
        params.append(limit)
        with self._lock:
            rows = self._conn.execute(sql, params).fetchall()
        return [self._memory_row_to_dict(row) for row in rows]

    def update_memory(self, memory_id: str, **changes: Any) -> bool:
        allowed = {
            "kind",
            "content",
            "context",
            "source",
            "importance",
            "confidence",
            "retention_until",
            "metadata",
        }
        unknown = set(changes) - allowed
        if unknown:
            raise ValueError(f"unknown memory fields: {sorted(unknown)}")
        if not changes:
            return False
        if "kind" in changes and changes["kind"] not in _MEMORY_KINDS:
            raise ValueError(f"invalid memory kind: {changes['kind']!r}")
        if "importance" in changes and not 0.0 <= float(changes["importance"]) <= 1.0:
            raise ValueError("importance must be between 0 and 1")
        if "confidence" in changes and not 0.0 <= float(changes["confidence"]) <= 1.0:
            raise ValueError("confidence must be between 0 and 1")
        if "content" in changes and (
            not isinstance(changes["content"], str) or not changes["content"].strip()
        ):
            raise ValueError("memory content must be a non-empty string")

        assignments = ["updated_at = ?"]
        params: list[Any] = [utcnow()]
        for key, value in changes.items():
            if key == "metadata":
                value = json.dumps(value or {}, ensure_ascii=False)
            assignments.append(f"{key} = ?")
            params.append(value)
        params.append(memory_id)
        with self._transaction() as conn:
            # Column names come only from the fixed allowlist above; values are
            # always bound parameters.
            cursor = conn.execute(
                f"UPDATE memories SET {', '.join(assignments)} WHERE id = ?",  # noqa: S608
                params,
            )
            return cursor.rowcount > 0

    def delete_memory(self, memory_id: str) -> bool:
        with self._transaction() as conn:
            cursor = conn.execute("DELETE FROM memories WHERE id = ?", (memory_id,))
            return cursor.rowcount > 0

    # ------------------------------------------------------------------
    # Export / backup
    # ------------------------------------------------------------------
    def export(self, path: str | Path | None = None) -> dict[str, Any]:
        with self._lock:
            conversations = self.list_conversations(limit=100_000)
            for conversation in conversations:
                conversation["messages"] = self.list_messages(conversation["id"], limit=100_000)
            memories = self.list_memories(limit=100_000)
        payload = {
            "exporter": "reactor-personal-store",
            "schema_version": _SCHEMA_VERSION,
            "exported_at": utcnow(),
            "conversations": conversations,
            "memories": memories,
            "settings": self.get_app_settings(),
        }
        if path is not None:
            target = Path(path).expanduser()
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
            with suppress(OSError):
                target.chmod(0o600)
        return payload
