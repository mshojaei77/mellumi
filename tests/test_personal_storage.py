"""Local-first persistence and memory storage tests."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path

import pytest

from reactmcp.personal import PersonalStore


def test_store_persists_conversations_and_messages(tmp_path: Path) -> None:
    db_path = tmp_path / "reactor.db"
    store = PersonalStore(db_path)
    conversation_id = store.create_conversation("Project plan")
    store.add_message(conversation_id, "user", "I use a standing desk")
    store.add_message(conversation_id, "assistant", "Noted.")
    store.close()

    reopened = PersonalStore(db_path)
    try:
        conversations = reopened.list_conversations()
        assert len(conversations) == 1
        assert conversations[0]["id"] == conversation_id
        assert conversations[0]["title"] == "Project plan"
        assert conversations[0]["message_count"] == 2
        assert conversations[0]["last_message"] == "Noted."

        messages = reopened.list_messages(conversation_id)
        assert [m["role"] for m in messages] == ["user", "assistant"]
        assert [m["content"] for m in messages] == [
            "I use a standing desk",
            "Noted.",
        ]
        assert reopened.get_conversation(conversation_id) is not None
        assert reopened.get_conversation("missing") is None
        assert reopened._conn.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
    finally:
        reopened.close()


def test_version_one_store_migrates_to_include_settings(tmp_path: Path) -> None:
    db_path = tmp_path / "reactor.db"
    with PersonalStore(db_path) as store:
        conversation_id = store.create_conversation("Existing data")

    with sqlite3.connect(db_path) as connection:
        connection.execute("DROP TABLE app_settings")
        connection.execute("DROP TABLE approval_requests")
        connection.execute("PRAGMA user_version = 1")

    with PersonalStore(db_path) as migrated:
        assert migrated.get_conversation(conversation_id) is not None
        migrated.update_app_settings({"history_limit": 12})
        assert migrated.get_app_settings() == {"history_limit": 12}
        assert migrated._conn.execute("PRAGMA user_version").fetchone()[0] == 3


def test_version_two_store_migrates_to_include_approval_requests(tmp_path: Path) -> None:
    db_path = tmp_path / "reactor.db"
    with PersonalStore(db_path) as store:
        store.update_app_settings({"history_limit": 12})

    with sqlite3.connect(db_path) as connection:
        connection.execute("DROP TABLE approval_requests")
        connection.execute("PRAGMA user_version = 2")

    with PersonalStore(db_path) as migrated:
        assert migrated.get_app_settings() == {"history_limit": 12}
        assert migrated._conn.execute("PRAGMA user_version").fetchone()[0] == 3
        tables = {
            row[0]
            for row in migrated._conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table'"
            ).fetchall()
        }
        assert "approval_requests" in tables


def test_approval_records_are_owner_bound_one_time_and_expire(tmp_path: Path) -> None:
    with PersonalStore(tmp_path / "reactor.db") as store:
        store.create_approval_request(
            request_id="request-approved",
            owner_id="session-a",
            run_id="run-a",
            operation_fingerprint="fingerprint-a",
            policy_revision="policy-a",
            preview={"tool_id": "workspace.write", "arguments": {"path": "notes.md"}},
            created_at="2026-12-29T10:00:00+00:00",
            expires_at="2026-12-29T10:02:00+00:00",
        )
        store.create_approval_request(
            request_id="request-expired",
            owner_id="session-a",
            run_id="run-b",
            operation_fingerprint="fingerprint-b",
            policy_revision="policy-a",
            preview={"tool_id": "workspace.write"},
            created_at="2026-12-29T10:00:00+00:00",
            expires_at="2026-12-29T10:01:00+00:00",
        )

        assert (
            store.resolve_approval_request(
                request_id="request-approved",
                owner_id="other-session",
                approved=True,
                now="2026-12-29T10:00:30+00:00",
                operation_fingerprint="fingerprint-a",
                policy_revision="policy-a",
            )
            is None
        )
        assert (
            store.resolve_approval_request(
                request_id="request-approved",
                owner_id="session-a",
                approved=True,
                now="2026-12-29T10:00:30+00:00",
                operation_fingerprint="different-operation",
                policy_revision="policy-a",
            )
            is None
        )
        approved = store.resolve_approval_request(
            request_id="request-approved",
            owner_id="session-a",
            approved=True,
            now="2026-12-29T10:00:30+00:00",
            operation_fingerprint="fingerprint-a",
            policy_revision="policy-a",
        )
        assert approved is not None
        assert approved["state"] == "approved"
        assert approved["operation_fingerprint"] == "fingerprint-a"
        assert approved["policy_revision"] == "policy-a"
        assert approved["preview"]["tool_id"] == "workspace.write"

        duplicate = store.resolve_approval_request(
            request_id="request-approved",
            owner_id="session-a",
            approved=False,
            now="2026-12-29T10:00:45+00:00",
            operation_fingerprint="fingerprint-a",
            policy_revision="policy-a",
        )
        assert duplicate is not None
        assert duplicate["state"] == "approved"

        expired = store.resolve_approval_request(
            request_id="request-expired",
            owner_id="session-a",
            approved=True,
            now="2026-12-29T10:01:00+00:00",
            operation_fingerprint="fingerprint-b",
            policy_revision="policy-a",
        )
        assert expired is not None
        assert expired["state"] == "expired"

        assert store.expire_unresolved_approval_requests() == 0


def test_restart_expires_unresolved_approval_records(tmp_path: Path) -> None:
    db_path = tmp_path / "reactor.db"
    with PersonalStore(db_path) as store:
        store.create_approval_request(
            request_id="request-pending",
            owner_id="old-session",
            run_id="run-a",
            operation_fingerprint="fingerprint-a",
            policy_revision="policy-a",
            preview={"tool_id": "workspace.write"},
            created_at="2026-12-29T10:00:00+00:00",
            expires_at="2026-12-29T10:02:00+00:00",
        )

    with PersonalStore(db_path) as restarted:
        assert restarted.expire_unresolved_approval_requests() == 1
        expired = restarted.resolve_approval_request(
            request_id="request-pending",
            owner_id="old-session",
            approved=True,
            now="2026-12-29T10:00:30+00:00",
            operation_fingerprint="fingerprint-a",
            policy_revision="policy-a",
        )
        assert expired is not None
        assert expired["state"] == "expired"


def test_message_search_uses_fts5_and_returns_snippets(tmp_path: Path) -> None:
    with PersonalStore(tmp_path / "reactor.db") as store:
        conversation_id = store.create_conversation()
        store.add_message(conversation_id, "user", "Lunch is at noon")
        store.add_message(conversation_id, "user", "The meeting moved to Monday")

        results = store.search_conversations("noon")
        assert len(results) == 1
        assert results[0]["conversation_id"] == conversation_id
        assert "noon" in results[0]["snippet"].lower()

        assert len(store.search_conversations("meeting")) == 1
        assert store.search_conversations("nonexistent term") == []
        # FTS5 unicode61 folding is case-insensitive.
        assert len(store.search_conversations("NOON")) == 1


def test_memory_crud_search_update_and_delete(tmp_path: Path) -> None:
    with PersonalStore(tmp_path / "reactor.db") as store:
        preference_id = store.add_memory(
            "preference",
            "User prefers dark mode",
            context="interface",
            importance=0.9,
            metadata={"source": "onboarding"},
        )
        store.add_memory(
            "fact",
            "The user works from home",
            importance=0.4,
        )

        results = store.search_memories("dark")
        assert len(results) == 1
        assert results[0]["id"] == preference_id
        assert results[0]["kind"] == "preference"
        assert results[0]["metadata"] == {"source": "onboarding"}

        assert len(store.list_memories(kind="preference")) == 1
        assert len(store.list_memories()) == 2

        assert store.update_memory(
            preference_id,
            content="User prefers dark mode and a compact sidebar",
            importance=0.95,
            metadata={"source": "onboarding", "verified": True},
        )
        updated = store.list_memories(kind="preference")[0]
        assert updated["content"] == "User prefers dark mode and a compact sidebar"
        assert updated["importance"] == 0.95
        assert updated["metadata"]["verified"] is True

        assert store.search_memories("sidebar")[0]["id"] == preference_id
        assert store.delete_memory(preference_id) is True
        assert store.search_memories("dark") == []
        assert store.list_memories() == [
            m for m in store.list_memories() if m["id"] != preference_id
        ]
        assert store.delete_memory(preference_id) is False


def test_memory_survives_restart_and_fts_trigger_tracks_deletes(
    tmp_path: Path,
) -> None:
    db_path = tmp_path / "reactor.db"
    store = PersonalStore(db_path)
    memory_id = store.add_memory("fact", "The shipping address is known")
    store.close()

    reopened = PersonalStore(db_path)
    try:
        assert len(reopened.search_memories("shipping")) == 1
        assert reopened.delete_memory(memory_id) is True
        assert reopened.search_memories("shipping") == []
        assert reopened.list_memories() == []
    finally:
        reopened.close()


def test_delete_conversation_cascades_and_clears_search_index(tmp_path: Path) -> None:
    with PersonalStore(tmp_path / "reactor.db") as store:
        conversation_id = store.create_conversation("Temporary")
        store.add_message(conversation_id, "user", "delete me please")
        assert len(store.search_conversations("delete")) == 1

        assert store.delete_conversation(conversation_id) is True
        assert store.delete_conversation(conversation_id) is False
        assert store.list_conversations() == []
        assert store.search_conversations("delete") == []
        assert store.list_messages(conversation_id) == []


def test_export_contains_conversations_messages_and_memories(
    tmp_path: Path,
) -> None:
    export_path = tmp_path / "export.json"
    with PersonalStore(tmp_path / "reactor.db") as store:
        conversation_id = store.create_conversation("Backup")
        store.add_message(conversation_id, "user", "Remember this export")
        store.add_memory("fact", "An exported memory")

        payload = store.export(export_path)
        assert export_path.is_file()
        assert payload["schema_version"] == 3
        assert len(payload["conversations"]) == 1
        assert payload["conversations"][0]["messages"][0]["content"] == ("Remember this export")
        assert len(payload["memories"]) == 1

    loaded = json.loads(export_path.read_text(encoding="utf-8"))
    assert loaded["conversations"][0]["messages"][0]["role"] == "user"
    assert loaded["memories"][0]["content"] == "An exported memory"


def test_invalid_inputs_are_rejected(tmp_path: Path) -> None:
    with PersonalStore(tmp_path / "reactor.db") as store:
        conversation_id = store.create_conversation()
        with pytest.raises(ValueError):
            store.add_message(conversation_id, "invalid", "hello")  # type: ignore[arg-type]
        with pytest.raises(ValueError):
            store.add_message(conversation_id, "user", "   ")
        with pytest.raises(ValueError):
            store.add_message("missing", "user", "hello")
        with pytest.raises(ValueError):
            store.add_memory("invalid", "content")  # type: ignore[arg-type]
        with pytest.raises(ValueError):
            store.add_memory("fact", "content", importance=1.5)
        with pytest.raises(ValueError):
            store.add_memory("fact", "content", confidence=-0.1)
        with pytest.raises(ValueError):
            store.list_conversations(limit=0)
        with pytest.raises(ValueError):
            store.update_memory("missing", unknown_field=True)


def test_update_memory_rejects_invalid_values(tmp_path: Path) -> None:
    with PersonalStore(tmp_path / "reactor.db") as store:
        memory_id = store.add_memory("fact", "Stable content")
        with pytest.raises(ValueError):
            store.update_memory(memory_id, importance=2.0)
        with pytest.raises(ValueError):
            store.update_memory(memory_id, content="   ")
        with pytest.raises(ValueError):
            store.update_memory(memory_id, kind="invalid")  # type: ignore[arg-type]
        assert store.update_memory(memory_id, context="new context") is True
        assert store.list_memories()[0]["context"] == "new context"
