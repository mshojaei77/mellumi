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
        assert migrated._conn.execute("PRAGMA user_version").fetchone()[0] == 5


def test_version_two_store_migrates_to_include_approval_requests(tmp_path: Path) -> None:
    db_path = tmp_path / "reactor.db"
    with PersonalStore(db_path) as store:
        store.update_app_settings({"history_limit": 12})

    with sqlite3.connect(db_path) as connection:
        connection.execute("DROP TABLE approval_requests")
        connection.execute("PRAGMA user_version = 2")

    with PersonalStore(db_path) as migrated:
        assert migrated.get_app_settings() == {"history_limit": 12}
        assert migrated._conn.execute("PRAGMA user_version").fetchone()[0] == 5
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


def test_approval_history_is_newest_first_and_does_not_expose_owner_id(
    tmp_path: Path,
) -> None:
    with PersonalStore(tmp_path / "reactor.db") as store:
        for request_id, created_at in (
            ("request-old", "2026-12-29T10:00:00+00:00"),
            ("request-new", "2026-12-29T10:01:00+00:00"),
        ):
            store.create_approval_request(
                request_id=request_id,
                owner_id="private-run-owner",
                run_id=f"run-{request_id}",
                operation_fingerprint=f"fingerprint-{request_id}",
                policy_revision="policy-a",
                preview={"tool_name": "read", "arguments": {"path": "notes.md"}},
                created_at=created_at,
                expires_at="2026-12-29T10:03:00+00:00",
            )

        history = store.list_approval_requests(limit=1)

        assert [item["request_id"] for item in history] == ["request-new"]
        assert "owner_id" not in history[0]
        assert history[0]["preview"]["tool_name"] == "read"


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


def test_main_conversation_is_created_once_and_cannot_be_deleted(tmp_path: Path) -> None:
    database = tmp_path / "reactor.db"
    with PersonalStore(database) as store:
        existing_side_chat = store.create_conversation("Existing side chat")

        main = store.ensure_main_conversation()
        repeated = store.ensure_main_conversation()

        assert main["id"] != existing_side_chat
        assert main["title"] == "Main chat"
        assert repeated["id"] == main["id"]
        assert store.delete_conversation(main["id"]) is False
        assert store.get_conversation(existing_side_chat) is not None

    with PersonalStore(database) as reopened:
        assert reopened.ensure_main_conversation()["id"] == main["id"]
        assert reopened.get_conversation(existing_side_chat) is not None


def test_schema_three_migrates_without_changing_existing_conversations(tmp_path: Path) -> None:
    database = tmp_path / "reactor.db"
    with PersonalStore(database) as store:
        existing = store.create_conversation("Before the consumer shell")
        store._conn.execute("PRAGMA user_version = 3")

    with PersonalStore(database) as migrated:
        version = migrated._conn.execute("PRAGMA user_version").fetchone()[0]
        assert version == 5
        assert migrated.get_conversation(existing) is not None
        assert migrated.ensure_main_conversation()["id"] != existing


def test_schema_four_migrates_without_changing_existing_records(tmp_path: Path) -> None:
    database = tmp_path / "reactor.db"
    with PersonalStore(database) as store:
        existing = store.create_conversation("Before artifact storage")
        store._conn.execute("PRAGMA user_version = 4")

    with PersonalStore(database) as migrated:
        version = migrated._conn.execute("PRAGMA user_version").fetchone()[0]
        assert version == 5
        assert migrated.get_conversation(existing) is not None
        assert migrated.list_artifacts() == []


def test_artifacts_persist_and_support_validated_crud(tmp_path: Path) -> None:
    database = tmp_path / "reactor.db"
    with PersonalStore(database) as store:
        created = store.create_artifact("  Research notes  ", "# Findings\n\nA checked result.")
        artifact_id = created["id"]

        assert created["title"] == "Research notes"
        assert created["format"] == "markdown"
        assert created["content"] == "# Findings\n\nA checked result."
        assert store.list_artifacts() == [
            {
                "id": artifact_id,
                "title": "Research notes",
                "format": "markdown",
                "created_at": created["created_at"],
                "updated_at": created["updated_at"],
                "content_bytes": len(b"# Findings\n\nA checked result."),
            }
        ]
        assert store.update_artifact(artifact_id, title="Reviewed notes")
        assert store.update_artifact(artifact_id, content="# Revised findings")
        updated = store.get_artifact(artifact_id)
        assert updated is not None
        assert updated["title"] == "Reviewed notes"
        assert updated["content"] == "# Revised findings"
        assert store.delete_artifact(artifact_id)
        assert not store.delete_artifact(artifact_id)
        assert store.get_artifact(artifact_id) is None

    with PersonalStore(database) as reopened:
        saved = reopened.create_artifact("Durable", "Survives restart.")
        artifact_id = saved["id"]

    with PersonalStore(database) as reopened:
        assert reopened.get_artifact(artifact_id)["content"] == "Survives restart."
        assert reopened.export()["artifacts"][0]["id"] == artifact_id


def test_artifact_store_rejects_empty_oversized_and_untyped_content(tmp_path: Path) -> None:
    with PersonalStore(tmp_path / "reactor.db") as store:
        with pytest.raises(ValueError, match="title"):
            store.create_artifact(" ", "valid content")
        with pytest.raises(ValueError, match="content"):
            store.create_artifact("Valid title", " ")
        with pytest.raises(ValueError, match="content"):
            store.create_artifact("Valid title", "\0invalid")
        with pytest.raises(ValueError, match="content"):
            store.create_artifact("Valid title", "x" * 512_001)


def test_goals_persist_status_and_links_without_mutating_linked_records(tmp_path: Path) -> None:
    database = tmp_path / "reactor.db"
    with PersonalStore(database) as store:
        conversation_id = store.create_conversation("Research notes")
        goal = store.create_goal(
            "Learn German",
            "Practice a little each week.",
            target_at="2027-06-01T00:00:00+00:00",
        )
        assert store.link_goal(goal["id"], "conversation", conversation_id)
        assert not store.link_goal(goal["id"], "conversation", conversation_id)
        assert store.update_goal(goal["id"], status="paused")

        saved = store.get_goal(goal["id"])
        assert saved is not None
        assert saved["status"] == "paused"
        assert saved["target_at"] == "2027-06-01T00:00:00+00:00"
        assert saved["links"] == [
            {
                "entity_type": "conversation",
                "entity_id": conversation_id,
                "created_at": saved["links"][0]["created_at"],
            }
        ]
        assert store.delete_goal(goal["id"])
        assert store.get_conversation(conversation_id) is not None

    with PersonalStore(database) as reopened:
        assert reopened.list_goals() == []


def test_goal_store_validates_user_content_and_status(tmp_path: Path) -> None:
    with PersonalStore(tmp_path / "reactor.db") as store:
        with pytest.raises(ValueError, match="title"):
            store.create_goal(" ")
        with pytest.raises(ValueError, match="status"):
            store.create_goal("Goal", status="running")
        goal = store.create_goal("A goal")
        with pytest.raises(ValueError, match="status"):
            store.update_goal(goal["id"], status="running")


def test_goal_links_reject_missing_conversations_and_tasks(tmp_path: Path) -> None:
    with PersonalStore(tmp_path / "reactor.db") as store:
        goal = store.create_goal("A goal")
        with pytest.raises(ValueError, match="unknown conversation"):
            store.link_goal(goal["id"], "conversation", "missing-conversation")
        with pytest.raises(ValueError, match="unknown task"):
            store.link_goal(goal["id"], "task", "missing-task")
        assert store.get_goal(goal["id"])["links"] == []


def test_clear_memories_removes_records_and_search_index_entries(tmp_path: Path) -> None:
    with PersonalStore(tmp_path / "reactor.db") as store:
        store.add_memory("fact", "One saved fact")
        store.add_memory("preference", "A saved preference")

        assert store.clear_memories() == 2
        assert store.clear_memories() == 0
        assert store.list_memories() == []
        assert store.search_memories("saved") == []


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


def test_export_contains_conversations_messages_memories_goals_and_artifacts(
    tmp_path: Path,
) -> None:
    export_path = tmp_path / "export.json"
    with PersonalStore(tmp_path / "reactor.db") as store:
        conversation_id = store.create_conversation("Backup")
        store.add_message(conversation_id, "user", "Remember this export")
        store.add_memory("fact", "An exported memory")
        goal = store.create_goal("An exported goal")
        store.link_goal(goal["id"], "conversation", conversation_id)
        artifact = store.create_artifact("Saved note", "# Preserve this too.")

        payload = store.export(export_path)
        assert export_path.is_file()
        assert payload["schema_version"] == 5
        assert len(payload["conversations"]) == 1
        assert payload["conversations"][0]["messages"][0]["content"] == ("Remember this export")
        assert len(payload["memories"]) == 1
        assert payload["goals"][0]["id"] == goal["id"]
        assert payload["goals"][0]["links"][0]["entity_id"] == conversation_id
        assert payload["artifacts"] == [artifact]

    loaded = json.loads(export_path.read_text(encoding="utf-8"))
    assert loaded["conversations"][0]["messages"][0]["role"] == "user"
    assert loaded["memories"][0]["content"] == "An exported memory"
    assert loaded["goals"][0]["id"] == goal["id"]
    assert loaded["goals"][0]["links"][0]["entity_id"] == conversation_id
    assert loaded["artifacts"][0]["content"] == "# Preserve this too."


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
