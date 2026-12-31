"""Protocol, dispatcher and sidecar tests for the desktop IPC boundary."""

from __future__ import annotations

import asyncio
import json
import os
import sys
import types
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest

import reactmcp.desktop.backend as desktop_backend
from reactmcp.desktop.backend import Backend
from reactmcp.desktop.dispatcher import Dispatcher
from reactmcp.desktop.protocol import (
    MAX_MESSAGE_BYTES,
    ProtocolError,
    Request,
    fail,
    parse_request,
)
from reactmcp.personal import AgentTurnRunner, PersonalStore
from tests.helpers import write_config

SOURCE_ROOT = str(Path(__file__).resolve().parents[1] / "src")


class FakeRunner:
    def __init__(self, *, delay: float = 0.0, reply: str = "hello from the engine") -> None:
        self.delay = delay
        self.reply = reply
        self.calls: list[str] = []

    async def run(self, goal: str, history: list[dict], context: str) -> str:
        self.calls.append(goal)
        await asyncio.sleep(self.delay)
        return self.reply


class ClosableRunner(FakeRunner):
    def __init__(self) -> None:
        super().__init__()
        self.close_calls = 0

    async def aclose(self) -> None:
        self.close_calls += 1


class StreamingRunner:
    supports_streaming = True

    def __init__(self) -> None:
        self.started = asyncio.Event()

    async def run(self, goal: str, history: list[dict], context: str) -> str:
        del history, context
        return f"reply:{goal}"

    async def run_stream(
        self,
        goal: str,
        history: list[dict],
        context: str,
        *,
        on_delta: Callable[[str], None],
    ) -> str:
        del history, context
        self.started.set()
        on_delta("streamed ")
        await asyncio.sleep(0)
        on_delta("reply")
        return f"streamed reply for {goal}"


class CancellableStreamingRunner(StreamingRunner):
    async def run_stream(
        self,
        goal: str,
        history: list[dict],
        context: str,
        *,
        on_delta: Callable[[str], None],
    ) -> str:
        del goal, history, context
        self.started.set()
        on_delta("partial answer")
        await asyncio.Event().wait()
        return "unreachable"


class ApprovalRunner:
    def __init__(self, *, run_id: str) -> None:
        self.started = asyncio.Event()
        self.request = SimpleNamespace(
            run_id=run_id,
            operation_fingerprint="a" * 64,
            policy_revision="b" * 64,
            tool_id="files.write",
            tool_name="write",
            description="Write one local file",
            reason="This tool can change local files.",
            risk_score=2.5,
            target="files",
            estimated_cost_usd=0.0,
            cost_known=True,
            preview_arguments={"path": "report.md", "content": "[REDACTED]"},
        )
        self.approved: bool | None = None

    async def run_with_approval(
        self,
        goal: str,
        history: list[dict],
        context: str,
        *,
        execution_id: str,
        approval_handler: Callable[[object], object],
    ) -> str:
        del goal, history, context
        assert execution_id == self.request.run_id
        self.started.set()
        result = approval_handler(self.request)
        if asyncio.iscoroutine(result):
            self.approved = await result
        else:
            self.approved = bool(result)
        return "approved" if self.approved else "denied"


def make_backend(tmp_path: Path, **kwargs: object) -> Backend:
    return Backend(
        db_path=tmp_path / "reactor.db",
        config_path=None,
        runner=kwargs.get("runner", FakeRunner()),  # type: ignore[arg-type]
    )


async def test_backend_aclose_closes_runner_after_sync_shutdown(tmp_path: Path) -> None:
    runner = ClosableRunner()
    backend = make_backend(tmp_path, runner=runner)

    backend.request_shutdown()
    await backend.aclose()
    await backend.aclose()

    assert runner.close_calls == 1


async def test_backend_aclose_can_retry_runner_cleanup_after_failure(tmp_path: Path) -> None:
    class RetryCloseRunner(ClosableRunner):
        async def aclose(self) -> None:
            self.close_calls += 1
            if self.close_calls == 1:
                raise RuntimeError("temporary close failure")

    runner = RetryCloseRunner()
    backend = make_backend(tmp_path, runner=runner)

    with pytest.raises(RuntimeError, match="temporary close failure"):
        await backend.aclose()
    await backend.aclose()

    assert runner.close_calls == 2


async def call(dispatcher: Dispatcher, method: str, params: dict, request_id: str = "1"):
    response = await dispatcher.dispatch(
        Request(protocol_version=1, id=request_id, method=method, params=params)
    )
    if response.error is not None:
        raise AssertionError(f"{method} failed: {response.error.code}: {response.error.message}")
    return response.result


async def call_raw(dispatcher: Dispatcher, method: str, params: dict, request_id: str = "1"):
    return await dispatcher.dispatch(
        Request(protocol_version=1, id=request_id, method=method, params=params)
    )


async def test_hello_health_and_settings(tmp_path: Path) -> None:
    backend = make_backend(tmp_path)
    dispatcher = Dispatcher(backend)
    try:
        hello = await call(dispatcher, "system.hello", {})
        assert hello["protocol_version"] == 1
        assert hello["capabilities"]["streaming"] is False

        health = await call(dispatcher, "system.health", {})
        assert health["ok"] is True
        assert health["streaming_supported"] is False
        assert health["runtime"]["task_engine"] is False
        assert health["runtime"]["bundled_runtime"] is False

        settings = await call(dispatcher, "settings.get", {})
        assert settings["history_limit"] == 8
        assert settings["assistant_name"] == "Mellumi"
        assert settings["onboarding_complete"] is False
        assert settings["include_memory"] is True
        updated = await call(dispatcher, "settings.update", {"history_limit": 4, "memory_limit": 2})
        assert updated["settings"]["history_limit"] == 4
        assert updated["settings"]["memory_limit"] == 2
    finally:
        backend.shutdown()


async def test_settings_update_is_atomic_and_survives_backend_restart(tmp_path: Path) -> None:
    backend = make_backend(tmp_path)
    dispatcher = Dispatcher(backend)
    try:
        rejected = await call_raw(
            dispatcher,
            "settings.update",
            {"history_limit": 4, "memory_limit": 100},
        )
        assert rejected.error is not None
        assert rejected.error.code == "INVALID_PARAMS"
        unchanged = await call(dispatcher, "settings.get", {})
        assert unchanged["history_limit"] == 8
        assert unchanged["memory_limit"] == 5

        updated = await call(
            dispatcher,
            "settings.update",
            {
                "history_limit": 4,
                "memory_limit": 2,
                "assistant_name": "Milo",
                "onboarding_complete": True,
                "include_memory": False,
            },
        )
        assert updated["settings"]["history_limit"] == 4
        assert updated["settings"]["memory_limit"] == 2
        assert updated["settings"]["assistant_name"] == "Milo"
        assert updated["settings"]["onboarding_complete"] is True
        assert updated["settings"]["include_memory"] is False
    finally:
        backend.shutdown()

    restarted = make_backend(tmp_path)
    try:
        settings = await call(Dispatcher(restarted), "settings.get", {})
        assert settings["history_limit"] == 4
        assert settings["memory_limit"] == 2
        assert settings["assistant_name"] == "Milo"
        assert settings["onboarding_complete"] is True
        assert settings["include_memory"] is False
    finally:
        restarted.shutdown()


async def test_settings_migrate_only_the_former_default_assistant_name(tmp_path: Path) -> None:
    db_path = tmp_path / "reactor.db"
    store = PersonalStore(db_path)
    store.update_app_settings({"assistant_name": "ReActor"})
    store.close()

    backend = Backend(db_path=db_path, runner=FakeRunner())
    try:
        settings = await call(Dispatcher(backend), "settings.get", {})
        assert settings["assistant_name"] == "Mellumi"
        assert backend.store.get_app_settings()["assistant_name"] == "Mellumi"
    finally:
        backend.shutdown()

    custom_store = PersonalStore(db_path)
    custom_store.update_app_settings({"assistant_name": "Milo"})
    custom_store.close()

    custom_backend = Backend(db_path=db_path, runner=FakeRunner())
    try:
        settings = await call(Dispatcher(custom_backend), "settings.get", {})
        assert settings["assistant_name"] == "Milo"
        assert custom_backend.store.get_app_settings()["assistant_name"] == "Milo"
    finally:
        custom_backend.shutdown()


async def test_desktop_memory_methods_use_persistent_personal_store(tmp_path: Path) -> None:
    backend = make_backend(tmp_path)
    dispatcher = Dispatcher(backend)
    try:
        created = await call(
            dispatcher,
            "memory.add",
            {
                "kind": "preference",
                "content": "Prefers short weekly summaries",
                "context": "communication",
            },
        )
        memory_id = created["memory_id"]
        assert created["created"] is True

        listed = await call(dispatcher, "memory.list", {"kind": "preference", "limit": 10})
        assert [item["id"] for item in listed["memories"]] == [memory_id]
        searched = await call(
            dispatcher,
            "memory.search",
            {"query": "weekly summaries", "limit": 10},
        )
        assert searched["memories"][0]["content"] == "Prefers short weekly summaries"

        updated = await call(
            dispatcher,
            "memory.update",
            {"memory_id": memory_id, "content": "Prefers concise weekly updates"},
        )
        assert updated["updated"] is True
        refreshed = await call(dispatcher, "memory.list", {"limit": 10})
        assert refreshed["memories"][0]["content"] == "Prefers concise weekly updates"

        deleted = await call(dispatcher, "memory.delete", {"memory_id": memory_id})
        assert deleted["deleted"] is True
        cleared = await call(dispatcher, "memory.clear", {})
        assert cleared["deleted_count"] == 0
    finally:
        backend.shutdown()


async def test_desktop_main_conversation_is_stable_and_protected(tmp_path: Path) -> None:
    backend = make_backend(tmp_path)
    dispatcher = Dispatcher(backend)
    try:
        main = await call(dispatcher, "chat.main.get", {})
        repeated = await call(dispatcher, "chat.main.get", {})
        side_chat = await call(
            dispatcher,
            "chat.conversations.create",
            {"title": "Project research"},
        )

        assert main["conversation"]["id"] == repeated["conversation"]["id"]
        assert main["conversation"]["id"] != side_chat["conversation_id"]
        deleted = await call(
            dispatcher,
            "chat.conversations.delete",
            {"conversation_id": main["conversation"]["id"]},
        )
        assert deleted["deleted"] is False
        assert (await call(dispatcher, "chat.main.get", {}))["conversation"]["id"] == main[
            "conversation"
        ]["id"]
    finally:
        backend.shutdown()


async def test_desktop_goals_are_persisted_validated_and_linkable(tmp_path: Path) -> None:
    backend = make_backend(tmp_path)
    dispatcher = Dispatcher(backend)
    try:
        created = await call(
            dispatcher,
            "goals.create",
            {"title": "Weekly reading", "description": "Review one paper."},
        )
        goal_id = created["goal"]["id"]
        conversation = await call(
            dispatcher,
            "chat.conversations.create",
            {"title": "Paper notes"},
        )
        linked = await call(
            dispatcher,
            "goals.link",
            {
                "goal_id": goal_id,
                "entity_type": "conversation",
                "entity_id": conversation["conversation_id"],
            },
        )
        assert linked["linked"] is True
        assert (await call(dispatcher, "goals.get", {"goal_id": goal_id}))["goal"]["links"][0][
            "entity_id"
        ] == conversation["conversation_id"]
        updated = await call(
            dispatcher,
            "goals.update",
            {"goal_id": goal_id, "status": "completed"},
        )
        assert updated["goal"]["status"] == "completed"
        invalid = await dispatcher.dispatch(
            Request(
                protocol_version=1,
                id="invalid-goal-status",
                method="goals.update",
                params={"goal_id": goal_id, "status": "running"},
            )
        )
        assert invalid.error is not None
        assert invalid.error.code == "INVALID_PARAMS"
        assert (await call(dispatcher, "goals.list", {}))["goals"][0]["id"] == goal_id
    finally:
        backend.shutdown()


async def test_desktop_artifacts_are_persisted_validated_and_addressable(tmp_path: Path) -> None:
    events: list[object] = []
    backend = Backend(db_path=tmp_path / "artifacts.db", emit=events.append, load_env_file=False)
    dispatcher = Dispatcher(backend)
    try:
        created = await call(
            dispatcher,
            "artifacts.create",
            {"title": "Research notes", "content": "# Verified\n\nA durable result."},
        )
        artifact_id = created["artifact"]["id"]
        assert created["artifact"]["format"] == "markdown"
        assert created["artifact"]["content"] == "# Verified\n\nA durable result."
        assert any(
            getattr(event_item, "event", None) == "artifact.created"
            and getattr(event_item, "payload", {}).get("artifact_id") == artifact_id
            for event_item in events
        )

        listed = await call(dispatcher, "artifacts.list", {})
        assert [item["id"] for item in listed["artifacts"]] == [artifact_id]
        assert "content" not in listed["artifacts"][0]

        updated = await call(
            dispatcher,
            "artifacts.update",
            {"artifact_id": artifact_id, "title": "Reviewed notes"},
        )
        assert updated["artifact"]["title"] == "Reviewed notes"
        assert updated["artifact"]["content"] == "# Verified\n\nA durable result."

        fetched = await call(dispatcher, "artifacts.get", {"artifact_id": artifact_id})
        assert fetched["artifact"] == updated["artifact"]
        deleted = await call(dispatcher, "artifacts.delete", {"artifact_id": artifact_id})
        assert deleted["deleted"] is True
        assert (await call(dispatcher, "artifacts.list", {}))["artifacts"] == []

        invalid = await dispatcher.dispatch(
            Request(
                protocol_version=1,
                id="invalid-artifact",
                method="artifacts.create",
                params={"title": " ", "content": ""},
            )
        )
        assert invalid.error is not None
        assert invalid.error.code == "INVALID_PARAMS"
    finally:
        backend.shutdown()


async def test_chat_uses_real_chat_service_and_persists(tmp_path: Path) -> None:
    runner = FakeRunner(reply="the answer")
    backend = make_backend(tmp_path, runner=runner)
    dispatcher = Dispatcher(backend)
    try:
        first = await call(
            dispatcher,
            "chat.send",
            {"text": "What is 2+2?", "execution_id": "exec-1"},
        )
        assert first["reply"] == "the answer"
        assert first["conversation_id"]
        assert runner.calls == ["What is 2+2?"]

        history = await call(
            dispatcher, "chat.history", {"conversation_id": first["conversation_id"]}
        )
        assert [message["role"] for message in history["messages"]] == [
            "user",
            "assistant",
        ]
        assert history["messages"][-1]["content"] == "the answer"

        conversations = await call(dispatcher, "chat.conversations.list", {})
        assert any(c["id"] == first["conversation_id"] for c in conversations["conversations"])

        deleted = await call(
            dispatcher,
            "chat.conversations.delete",
            {"conversation_id": first["conversation_id"]},
        )
        assert deleted["deleted"] is True
        history_after = await call(
            dispatcher, "chat.history", {"conversation_id": first["conversation_id"]}
        )
        assert history_after["messages"] == []
    finally:
        backend.shutdown()


async def test_saved_memory_preference_controls_chat_without_overriding_explicit_choice(
    tmp_path: Path,
) -> None:
    class ContextRunner(FakeRunner):
        def __init__(self) -> None:
            super().__init__()
            self.contexts: list[str] = []

        async def run(self, goal: str, history: list[dict], context: str) -> str:
            self.contexts.append(context)
            return await super().run(goal, history, context)

    runner = ContextRunner()
    backend = make_backend(tmp_path, runner=runner)
    dispatcher = Dispatcher(backend)
    backend.store.add_memory("fact", "My favorite color is violet.")
    try:
        await call(dispatcher, "settings.update", {"include_memory": False})
    finally:
        backend.shutdown()

    backend = make_backend(tmp_path, runner=runner)
    dispatcher = Dispatcher(backend)
    try:
        await call(
            dispatcher,
            "chat.send",
            {"text": "favorite color violet", "execution_id": "memory-disabled"},
        )
        assert "violet" not in runner.contexts[-1]

        await call(
            dispatcher,
            "chat.send",
            {
                "text": "favorite color violet",
                "execution_id": "memory-explicitly-enabled",
                "include_memory": True,
            },
        )
        assert "violet" in runner.contexts[-1]
    finally:
        backend.shutdown()


async def test_conversations_can_be_created_renamed_and_recovered(tmp_path: Path) -> None:
    backend = make_backend(tmp_path)
    dispatcher = Dispatcher(backend)
    try:
        created = await call(
            dispatcher,
            "chat.conversations.create",
            {"title": "Weekend plans"},
            "create-conversation",
        )
        conversation_id = created["conversation_id"]
        assert created["conversation"]["title"] == "Weekend plans"

        renamed = await call(
            dispatcher,
            "chat.conversations.rename",
            {"conversation_id": conversation_id, "title": "Trip planning"},
            "rename-conversation",
        )
        assert renamed["renamed"] is True
        assert renamed["title"] == "Trip planning"
    finally:
        backend.shutdown()

    restarted = make_backend(tmp_path)
    try:
        conversations = await call(Dispatcher(restarted), "chat.conversations.list", {})
        assert conversations["conversations"][0]["id"] == conversation_id
        assert conversations["conversations"][0]["title"] == "Trip planning"
    finally:
        restarted.shutdown()


async def test_conversation_rename_rejects_empty_titles(tmp_path: Path) -> None:
    backend = make_backend(tmp_path)
    dispatcher = Dispatcher(backend)
    try:
        created = await call(dispatcher, "chat.conversations.create", {"title": "Existing"})
        response = await call_raw(
            dispatcher,
            "chat.conversations.rename",
            {"conversation_id": created["conversation_id"], "title": "  "},
        )
        assert response.error is not None
        assert response.error.code == "INVALID_PARAMS"
    finally:
        backend.shutdown()


async def test_conversation_create_rejects_whitespace_only_title(tmp_path: Path) -> None:
    backend = make_backend(tmp_path)
    dispatcher = Dispatcher(backend)
    try:
        response = await call_raw(
            dispatcher,
            "chat.conversations.create",
            {"title": "   "},
        )
        assert response.error is not None
        assert response.error.code == "INVALID_PARAMS"
    finally:
        backend.shutdown()


async def test_cancellation_acknowledges_and_stops_execution(tmp_path: Path) -> None:
    backend = make_backend(tmp_path, runner=FakeRunner(delay=30, reply="late"))
    dispatcher = Dispatcher(backend)
    try:
        task = asyncio.create_task(
            call_raw(
                dispatcher,
                "chat.send",
                {"text": "slow", "execution_id": "exec-slow"},
                "req-slow",
            )
        )
        for _ in range(50):
            if "exec-slow" in backend._executions:
                break
            await asyncio.sleep(0.01)
        assert "exec-slow" in backend._executions

        cancelled = await call(
            dispatcher, "chat.cancel", {"execution_id": "exec-slow"}, "req-cancel"
        )
        assert cancelled["cancelled"] is True

        response = await asyncio.wait_for(task, timeout=5)
        assert response.error is not None
        assert response.error.code == "CANCELLED"
    finally:
        backend.shutdown()


async def test_desktop_approval_is_bound_to_the_active_operation(tmp_path: Path) -> None:
    emitted: list[object] = []
    runner = ApprovalRunner(run_id="approval-run")
    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=None,
        emit=emitted.append,
        runner=runner,  # type: ignore[arg-type]
    )
    dispatcher = Dispatcher(backend)
    try:
        send_task = asyncio.create_task(
            call_raw(
                dispatcher,
                "chat.send",
                {"text": "write a report", "execution_id": "approval-run"},
            )
        )
        await asyncio.wait_for(runner.started.wait(), timeout=1)
        required = next(
            item for item in emitted if getattr(item, "event", None) == "approval.required"
        )
        payload = required.payload
        assert payload["execution_id"] == "approval-run"
        assert payload["tool_id"] == "files.write"
        assert payload["preview_arguments"] == {
            "path": "report.md",
            "content": "[REDACTED]",
        }
        assert payload["expires_at"]

        rejected_mismatch = await call_raw(
            dispatcher,
            "approval.respond",
            {
                "request_id": payload["request_id"],
                "execution_id": "approval-run",
                "operation_fingerprint": "c" * 64,
                "policy_revision": "b" * 64,
                "approved": True,
            },
        )
        assert rejected_mismatch.error is not None

        response = await call(
            dispatcher,
            "approval.respond",
            {
                "request_id": payload["request_id"],
                "execution_id": "approval-run",
                "operation_fingerprint": "a" * 64,
                "policy_revision": "b" * 64,
                "approved": True,
            },
        )
        assert response["state"] == "approved"
        assert response["approved"] is True
        sent = await asyncio.wait_for(send_task, timeout=1)
        assert sent.error is None
        assert sent.result["reply"] == "approved"
        assert runner.approved is True
        history = await call(dispatcher, "approval.history", {"limit": 10})
        assert history["approvals"][0]["state"] == "approved"
        assert history["approvals"][0]["preview"]["tool_name"] == "write"
        assert "owner_id" not in history["approvals"][0]
        duplicate = await call_raw(
            dispatcher,
            "approval.respond",
            {
                "request_id": payload["request_id"],
                "execution_id": "approval-run",
                "operation_fingerprint": "a" * 64,
                "policy_revision": "b" * 64,
                "approved": False,
            },
        )
        assert duplicate.error is not None
    finally:
        backend.shutdown()


async def test_cancelling_chat_denies_its_pending_approval(tmp_path: Path) -> None:
    emitted: list[object] = []
    runner = ApprovalRunner(run_id="approval-cancel")
    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=None,
        emit=emitted.append,
        runner=runner,  # type: ignore[arg-type]
    )
    dispatcher = Dispatcher(backend)
    try:
        send_task = asyncio.create_task(
            call_raw(
                dispatcher,
                "chat.send",
                {"text": "write a report", "execution_id": "approval-cancel"},
            )
        )
        await asyncio.wait_for(runner.started.wait(), timeout=1)
        required = next(
            item for item in emitted if getattr(item, "event", None) == "approval.required"
        )
        cancelled = await call(dispatcher, "chat.cancel", {"execution_id": "approval-cancel"})
        assert cancelled["cancelled"] is True
        response = await asyncio.wait_for(send_task, timeout=1)
        assert response.error is not None
        assert response.error.code == "CANCELLED"
        row = backend.store._conn.execute(
            "SELECT state FROM approval_requests WHERE request_id = ?",
            (required.payload["request_id"],),
        ).fetchone()
        assert row is not None and row["state"] == "denied"
        assert backend._pending_approvals == {}
        assert runner.approved is None
    finally:
        backend.shutdown()


async def test_user_denial_reaches_the_waiting_runtime(tmp_path: Path) -> None:
    emitted: list[object] = []
    runner = ApprovalRunner(run_id="approval-denied")
    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=None,
        emit=emitted.append,
        runner=runner,  # type: ignore[arg-type]
    )
    dispatcher = Dispatcher(backend)
    try:
        send_task = asyncio.create_task(
            call_raw(
                dispatcher,
                "chat.send",
                {"text": "write a report", "execution_id": "approval-denied"},
            )
        )
        await asyncio.wait_for(runner.started.wait(), timeout=1)
        required = next(
            item for item in emitted if getattr(item, "event", None) == "approval.required"
        )
        response = await call(
            dispatcher,
            "approval.respond",
            {
                "request_id": required.payload["request_id"],
                "execution_id": "approval-denied",
                "operation_fingerprint": "a" * 64,
                "policy_revision": "b" * 64,
                "approved": False,
            },
        )
        assert response["state"] == "denied"
        sent = await asyncio.wait_for(send_task, timeout=1)
        assert sent.error is None
        assert sent.result["reply"] == "denied"
        assert runner.approved is False
    finally:
        backend.shutdown()


async def test_unanswered_approval_expires_without_dispatch(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(desktop_backend, "_APPROVAL_TTL_SECONDS", 0.01)
    emitted: list[object] = []
    runner = ApprovalRunner(run_id="approval-expired")
    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=None,
        emit=emitted.append,
        runner=runner,  # type: ignore[arg-type]
    )
    dispatcher = Dispatcher(backend)
    try:
        sent = await asyncio.wait_for(
            call_raw(
                dispatcher,
                "chat.send",
                {"text": "write a report", "execution_id": "approval-expired"},
            ),
            timeout=1,
        )
        assert sent.error is None
        assert sent.result["reply"] == "denied"
        required = next(
            item for item in emitted if getattr(item, "event", None) == "approval.required"
        )
        row = backend.store._conn.execute(
            "SELECT state FROM approval_requests WHERE request_id = ?",
            (required.payload["request_id"],),
        ).fetchone()
        assert row is not None and row["state"] == "expired"
        assert runner.approved is False
        assert any(
            getattr(item, "event", None) == "approval.resolved"
            and item.payload["state"] == "expired"
            for item in emitted
        )
    finally:
        backend.shutdown()


async def test_chat_streams_ordered_deltas_and_persists_completed_turn(tmp_path: Path) -> None:
    emitted: list[object] = []
    runner = StreamingRunner()
    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=None,
        emit=emitted.append,
        runner=runner,
    )
    dispatcher = Dispatcher(backend)
    conversation_id = ""
    try:
        hello = await call(dispatcher, "system.hello", {})
        assert hello["capabilities"]["streaming"] is True

        result = await call(
            dispatcher,
            "chat.send",
            {"text": "hello", "execution_id": "stream-1"},
        )
        conversation_id = result["conversation_id"]

        deltas = [item for item in emitted if getattr(item, "event", None) == "chat.delta"]
        assert [item.payload["sequence"] for item in deltas] == [0, 1]
        assert [item.payload["delta"] for item in deltas] == ["streamed ", "reply"]
        assert result["reply"] == "streamed reply for hello"
        messages = await call(
            dispatcher, "chat.history", {"conversation_id": result["conversation_id"]}
        )
        assert [message["role"] for message in messages["messages"]] == ["user", "assistant"]
        assert messages["messages"][0]["provenance"]["status"] == "completed"
        assert messages["messages"][0]["provenance"]["execution_id"] == "stream-1"
        assert messages["messages"][1]["provenance"]["status"] == "completed"
    finally:
        backend.shutdown()

    restarted = make_backend(tmp_path)
    try:
        messages = await call(
            Dispatcher(restarted),
            "chat.history",
            {"conversation_id": conversation_id},
        )
        assert [message["role"] for message in messages["messages"]] == ["user", "assistant"]
        assert messages["messages"][-1]["content"] == "streamed reply for hello"
    finally:
        restarted.shutdown()


async def test_cancelled_stream_persists_interrupted_prompt_and_partial_reply(
    tmp_path: Path,
) -> None:
    emitted: list[object] = []
    runner = CancellableStreamingRunner()
    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=None,
        emit=emitted.append,
        runner=runner,
    )
    dispatcher = Dispatcher(backend)
    conversation_id = ""
    try:
        task = asyncio.create_task(
            call_raw(
                dispatcher,
                "chat.send",
                {"text": "slow", "execution_id": "stream-cancel"},
                "req-stream",
            )
        )
        await asyncio.wait_for(runner.started.wait(), timeout=1)
        cancelled = await call(
            dispatcher, "chat.cancel", {"execution_id": "stream-cancel"}, "req-stop"
        )
        assert cancelled["cancelled"] is True
        response = await asyncio.wait_for(task, timeout=1)
        assert response.error is not None
        assert response.error.code == "CANCELLED"
        assert any(getattr(item, "event", None) == "chat.cancelled" for item in emitted)

        conversations = await call(dispatcher, "chat.conversations.list", {})
        conversation_id = conversations["conversations"][0]["id"]
        messages = await call(dispatcher, "chat.history", {"conversation_id": conversation_id})
        assert [message["role"] for message in messages["messages"]] == ["user", "assistant"]
        assert messages["messages"][0]["provenance"]["status"] == "interrupted"
        assert messages["messages"][1]["content"] == "partial answer"
        assert messages["messages"][1]["provenance"]["status"] == "interrupted"
        assert messages["messages"][1]["provenance"]["partial"] is True
    finally:
        backend.shutdown()

    restarted = make_backend(tmp_path)
    try:
        messages = await call(
            Dispatcher(restarted),
            "chat.history",
            {"conversation_id": conversation_id},
        )
        assert messages["messages"][-1]["content"] == "partial answer"
        assert messages["messages"][-1]["provenance"]["status"] == "interrupted"
    finally:
        restarted.shutdown()


async def test_chat_provider_errors_are_specific_without_exception_details(
    tmp_path: Path,
) -> None:
    class RejectedRunner:
        async def run(self, goal: str, history: list[dict], context: str) -> str:
            del goal, history, context
            raise ConnectionError("private provider response")

    backend = make_backend(tmp_path, runner=RejectedRunner())
    try:
        response = await call_raw(
            Dispatcher(backend),
            "chat.send",
            {"text": "hello", "execution_id": "failed-provider"},
        )
        assert response.error is not None
        assert response.error.code == "PROVIDER_ERROR"
        assert "could not be reached" in response.error.message
        assert "private provider response" not in response.error.message
    finally:
        backend.shutdown()


async def test_restart_marks_an_unfinished_user_turn_interrupted(tmp_path: Path) -> None:
    db_path = tmp_path / "reactor.db"
    backend = Backend(db_path=db_path, config_path=None, runner=FakeRunner())
    conversation_id = backend.chat.new_conversation("Interrupted")
    backend.store.add_message(
        conversation_id,
        "user",
        "request interrupted by process exit",
        provenance={"kind": "user_input", "status": "in_progress", "execution_id": "old-run"},
    )
    backend.shutdown()

    restarted = Backend(db_path=db_path, config_path=None, runner=FakeRunner())
    try:
        messages = restarted.store.list_messages(conversation_id)
        assert messages[0]["provenance"]["status"] == "interrupted"
        assert messages[0]["provenance"]["execution_id"] == "old-run"
    finally:
        restarted.shutdown()


async def test_unknown_method_and_invalid_params(tmp_path: Path) -> None:
    backend = make_backend(tmp_path)
    dispatcher = Dispatcher(backend)
    try:
        unknown = await call_raw(dispatcher, "does.not.exist", {})
        assert unknown.error is not None
        assert unknown.error.code == "METHOD_NOT_FOUND"

        invalid = await call_raw(dispatcher, "chat.send", {"execution_id": "x"})
        assert invalid.error is not None
        assert invalid.error.code == "INVALID_PARAMS"

        bad_setting = await call_raw(dispatcher, "settings.update", {"history_limit": 1000})
        assert bad_setting.error is not None
        assert bad_setting.error.code == "INVALID_PARAMS"

        bad_transport = await call_raw(
            dispatcher,
            "integrations.connect",
            {
                "integration_id": "filesystem",
                "server_name": "local_files",
                "transport": [],
                "trusted": True,
            },
        )
        assert bad_transport.error is not None
        assert bad_transport.error.code == "INVALID_PARAMS"
    finally:
        backend.shutdown()


async def test_providers_tasks_and_integrations_are_real_reads(tmp_path: Path) -> None:
    backend = make_backend(tmp_path)
    dispatcher = Dispatcher(backend)
    try:
        providers = await call(dispatcher, "provider.list", {})
        assert providers["configured"] is False
        status = await call(dispatcher, "provider.status", {})
        assert status["configured"] is False

        tasks = await call(dispatcher, "task.list", {})
        assert tasks["tasks"] == []

        integrations = await call(dispatcher, "integrations.catalog", {})
        assert {item["id"] for item in integrations["integrations"]} >= {
            "exa",
            "firecrawl",
            "gmail",
        }
        connections = await call(dispatcher, "integrations.connections", {})
        assert connections["connections"] == []
    finally:
        backend.shutdown()


async def test_desktop_can_connect_and_test_a_reviewed_local_mcp_server(
    tmp_path: Path,
) -> None:
    script = tmp_path / "integration_server.py"
    script.write_text(
        """
from mcp.server.mcpserver import MCPServer

server = MCPServer(name="local-test", version="1.0")

@server.tool(name="lookup", description="Look up a test value.")
def lookup(value: str) -> str:
    return value

if __name__ == "__main__":
    server.run(transport="stdio")
""",
        encoding="utf-8",
    )
    config_path = write_config(tmp_path, {})
    runner = AgentTurnRunner(config_path=str(config_path), load_env_file=False)
    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=str(config_path),
        env={},
        runner=runner,
    )
    dispatcher = Dispatcher(backend)
    try:
        connected = await call(
            dispatcher,
            "integrations.connect",
            {
                "integration_id": "filesystem",
                "server_name": "local_files",
                "transport": "stdio",
                "command": sys.executable,
                "args": [str(script)],
                "trusted": True,
            },
        )
        connection = connected["connection"]
        assert connection["enabled"] is False
        assert connection["last_health"] is None

        tested = await call(
            dispatcher,
            "integrations.test",
            {"connection_id": connection["id"]},
        )
        assert tested["healthy"] is True
        assert tested["tool_count"] == 1
        assert tested["tools"] == [
            {
                "id": "local_files.lookup",
                "name": "lookup",
                "description": "Look up a test value.",
            }
        ]
        assert await call(
            dispatcher,
            "integrations.set_enabled",
            {"connection_id": connection["id"], "enabled": True},
        ) == {"connection_id": connection["id"], "enabled": True}
        assert await call(
            dispatcher,
            "integrations.set_enabled",
            {"connection_id": connection["id"], "enabled": False},
        ) == {"connection_id": connection["id"], "enabled": True}
        assert await call(
            dispatcher,
            "integrations.set_enabled",
            {"connection_id": connection["id"], "enabled": True},
        ) == {"connection_id": connection["id"], "enabled": True}
        assert await call(
            dispatcher,
            "integrations.disconnect",
            {"connection_id": connection["id"]},
        ) == {"connection_id": connection["id"], "disconnected": True}
        assert await backend.integration_connections() == []
        assert runner._ensure_runtime().config.enabled_servers == {}

        stored = await call(dispatcher, "integrations.connections", {})
        assert stored["connections"] == []
    finally:
        await backend.aclose()


async def test_enabled_connections_are_registered_in_the_next_agent_runtime(
    tmp_path: Path,
) -> None:
    config_path = write_config(tmp_path, {})
    script = tmp_path / "runtime_integration_server.py"
    script.write_text(
        """
from mcp.server.mcpserver import MCPServer

server = MCPServer(name="runtime-test", version="1.0")

@server.tool(name="lookup")
def lookup(value: str) -> str:
    return value

if __name__ == "__main__":
    server.run(transport="stdio")
""",
        encoding="utf-8",
    )
    runner = AgentTurnRunner(config_path=str(config_path), load_env_file=False)
    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=str(config_path),
        env={},
        runner=runner,
    )
    try:
        connection = await backend.integration_connect(
            integration_id="filesystem",
            server_name="local_files",
            transport="stdio",
            command=sys.executable,
            args=[str(script)],
            url=None,
            headers_env={},
            credential_env="",
            trusted=True,
            display_name=None,
        )
        assert connection["enabled"] is False
        tested = await backend.integration_test(connection["id"])
        assert tested["healthy"] is True

        assert await backend.set_connection_enabled(connection["id"], True) is True
        runtime = runner._ensure_runtime()
        assert set(runtime.config.enabled_servers) == {"local_files"}
        assert runtime.config.servers["local_files"].trusted is True
        from reactmcp.mcp.manager import MCPManager

        manager = MCPManager(runtime.config.enabled_servers, session_pool=runtime._session_pool)
        try:
            tools, failures = await manager.discover_all()
            assert failures == []
            assert [tool.id for tool in tools] == ["local_files.lookup"]
        finally:
            await manager.aclose()

        assert await backend.set_connection_enabled(connection["id"], False) is True
        runtime = runner._ensure_runtime()
        assert runtime.config.enabled_servers == {}
    finally:
        await backend.aclose()


async def test_enabled_connection_cannot_shadow_a_configured_server(
    tmp_path: Path,
) -> None:
    config_path = write_config(
        tmp_path,
        {
            "servers": {
                "local_files": {
                    "transport": "stdio",
                    "command": sys.executable,
                    "args": ["-c", "pass"],
                    "trusted": True,
                }
            }
        },
    )
    script = tmp_path / "conflicting_integration_server.py"
    script.write_text(
        """
from mcp.server.mcpserver import MCPServer

server = MCPServer(name="runtime-test", version="1.0")

@server.tool(name="lookup")
def lookup(value: str) -> str:
    return value

if __name__ == "__main__":
    server.run(transport="stdio")
""",
        encoding="utf-8",
    )
    runner = AgentTurnRunner(config_path=str(config_path), load_env_file=False)
    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=str(config_path),
        env={},
        runner=runner,
    )
    try:
        connection = await backend.integration_connect(
            integration_id="filesystem",
            server_name="local_files",
            transport="stdio",
            command=sys.executable,
            args=[str(script)],
            url=None,
            headers_env={},
            credential_env="",
            trusted=True,
            display_name=None,
        )
        assert (await backend.integration_test(connection["id"]))["healthy"] is True
        with pytest.raises(ValueError, match="conflict"):
            await backend.set_connection_enabled(connection["id"], True)
        stored = backend.integrations.get_connection(connection["id"])
        assert stored is not None
        assert stored["enabled"] is False
        assert set(runner._ensure_runtime().config.enabled_servers) == {"local_files"}
    finally:
        await backend.aclose()


async def test_enabled_integration_is_restored_after_backend_restart(tmp_path: Path) -> None:
    config_path = write_config(tmp_path, {})
    db_path = tmp_path / "reactor.db"
    script = tmp_path / "restart_integration_server.py"
    script.write_text(
        """
from mcp.server.mcpserver import MCPServer

server = MCPServer(name="runtime-test", version="1.0")

@server.tool(name="lookup")
def lookup(value: str) -> str:
    return value

if __name__ == "__main__":
    server.run(transport="stdio")
""",
        encoding="utf-8",
    )
    first_runner = AgentTurnRunner(config_path=str(config_path), load_env_file=False)
    first = Backend(db_path=db_path, config_path=str(config_path), env={}, runner=first_runner)
    connection = await first.integration_connect(
        integration_id="filesystem",
        server_name="local_files",
        transport="stdio",
        command=sys.executable,
        args=[str(script)],
        url=None,
        headers_env={},
        credential_env="",
        trusted=True,
        display_name=None,
    )
    assert (await first.integration_test(connection["id"]))["healthy"] is True
    await first.set_connection_enabled(connection["id"], True)
    await first.aclose()

    next_runner = AgentTurnRunner(config_path=str(config_path), load_env_file=False)
    next_backend = Backend(
        db_path=db_path,
        config_path=str(config_path),
        env={},
        runner=next_runner,
    )
    try:
        await next_backend.start()
        assert set(next_runner._ensure_runtime().config.enabled_servers) == {"local_files"}
    finally:
        await next_backend.aclose()


async def test_connection_must_pass_explicit_test_before_enable(tmp_path: Path) -> None:
    backend = make_backend(tmp_path)
    connection = await backend.integration_connect(
        integration_id="filesystem",
        server_name="local_files",
        transport="stdio",
        command=sys.executable,
        args=["-c", "pass"],
        url=None,
        headers_env={},
        credential_env="",
        trusted=True,
        display_name=None,
    )
    try:
        with pytest.raises(ValueError, match="must pass an explicit test"):
            await backend.set_connection_enabled(connection["id"], True)
        stored = backend.integrations.get_connection(connection["id"])
        assert stored is not None
        assert stored["enabled"] is False
    finally:
        await backend.aclose()


async def test_connection_enable_is_rejected_during_active_chat(tmp_path: Path) -> None:
    backend = make_backend(tmp_path, runner=FakeRunner(delay=0.1))
    dispatcher = Dispatcher(backend)
    connection = await backend.integration_connect(
        integration_id="filesystem",
        server_name="local_files",
        transport="stdio",
        command=sys.executable,
        args=["-c", "pass"],
        url=None,
        headers_env={},
        credential_env="",
        trusted=True,
        display_name=None,
    )
    try:
        send_task = asyncio.create_task(
            call(
                dispatcher,
                "chat.send",
                {"text": "wait briefly", "execution_id": "integration-lock"},
            )
        )
        for _ in range(50):
            if "integration-lock" in backend._executions:
                break
            await asyncio.sleep(0.001)
        with pytest.raises(ValueError, match="while an execution is active"):
            await backend.set_connection_enabled(connection["id"], True)
        with pytest.raises(ValueError, match="cannot be tested while an execution is active"):
            await backend.integration_test(connection["id"])
        with pytest.raises(ValueError, match="while an execution is active"):
            await backend.integration_disconnect(connection["id"])
        await send_task
        stored = backend.integrations.get_connection(connection["id"])
        assert stored is not None
        assert stored["enabled"] is False
    finally:
        await backend.aclose()


async def test_desktop_rejects_untrusted_mcp_launches_without_saving(
    tmp_path: Path,
) -> None:
    backend = make_backend(tmp_path)
    dispatcher = Dispatcher(backend)
    try:
        response = await call_raw(
            dispatcher,
            "integrations.connect",
            {
                "integration_id": "filesystem",
                "server_name": "local_files",
                "transport": "stdio",
                "command": sys.executable,
                "args": ["-c", "pass"],
                "trusted": False,
            },
        )
        assert response.error is not None
        assert response.error.code == "INVALID_PARAMS"
        assert await backend.integration_connections() == []
    finally:
        await backend.aclose()


async def test_integration_test_redacts_credentials_from_persisted_errors(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    secret = "private-integration-credential"
    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=None,
        env={"INTEGRATION_TEST_SECRET": secret},
        runner=FakeRunner(),
    )
    dispatcher = Dispatcher(backend)

    class FailedDiscoveryManager:
        def __init__(self, _servers: dict) -> None:
            pass

        async def discover_all(self) -> tuple[list, list]:
            return [], [
                SimpleNamespace(
                    message=f"server rejected credential {secret}",
                )
            ]

        async def aclose(self) -> None:
            return None

    monkeypatch.setattr(desktop_backend, "MCPManager", FailedDiscoveryManager)
    try:
        connected = await call(
            dispatcher,
            "integrations.connect",
            {
                "integration_id": "filesystem",
                "server_name": "local_files",
                "transport": "stdio",
                "command": sys.executable,
                "args": ["-c", "pass"],
                "credential_env": "INTEGRATION_TEST_SECRET",
                "trusted": True,
            },
        )
        result = await call(
            dispatcher,
            "integrations.test",
            {"connection_id": connected["connection"]["id"]},
        )
        assert result["healthy"] is False
        assert secret not in result["error"]
        connection = backend.integrations.get_connection(connected["connection"]["id"])
        assert connection is not None
        assert connection["last_health"] == "unhealthy"
        assert secret not in connection["last_error"]
    finally:
        await backend.aclose()


async def test_task_create_dispatch_runs_and_persists_a_one_time_task(tmp_path: Path) -> None:
    runner = FakeRunner(reply="scheduled result")
    backend = make_backend(tmp_path, runner=runner)
    dispatcher = Dispatcher(backend)
    due_at = datetime.now(UTC) + timedelta(seconds=1)
    try:
        await backend.start()
        created = await call(
            dispatcher,
            "task.create",
            {
                "prompt": "Prepare the daily brief",
                "schedule": {"kind": "once", "at": due_at.isoformat()},
            },
        )
        task_id = created["task_id"]
        assert created["task"]["state"] == "pending"
        for _ in range(300):
            task = backend.tasks.get_task(task_id)
            if task is not None and task["state"] == "completed":
                break
            await asyncio.sleep(0.01)
        assert task is not None
        assert task["state"] == "completed"
        assert task["last_result"] == "scheduled result"
        assert runner.calls == ["Prepare the daily brief"]

        invalid = await call_raw(
            dispatcher,
            "task.create",
            {
                "prompt": "reject malformed schedule",
                "schedule": {"kind": "once", "at": "not-a-timestamp"},
            },
        )
        assert invalid.error is not None
        assert invalid.error.code == "INVALID_PARAMS"
    finally:
        await backend.stop()


async def test_approval_gated_task_waits_until_approved_or_rejected(tmp_path: Path) -> None:
    runner = FakeRunner(reply="approved result")
    backend = make_backend(tmp_path, runner=runner)
    dispatcher = Dispatcher(backend)
    try:
        await backend.start()
        approved_due_at = datetime.now(UTC) + timedelta(seconds=1)
        approved = await call(
            dispatcher,
            "task.create",
            {
                "prompt": "Run only after review",
                "schedule": {"kind": "once", "at": approved_due_at.isoformat()},
                "requires_approval": True,
            },
        )
        approved_id = approved["task_id"]
        assert approved["task"]["state"] == "waiting_approval"
        await asyncio.sleep(0.05)
        assert runner.calls == []

        response = await call(dispatcher, "task.approve", {"task_id": approved_id})
        assert response["approved"] is True
        for _ in range(300):
            task = backend.tasks.get_task(approved_id)
            if task is not None and task["state"] == "completed":
                break
            await asyncio.sleep(0.01)
        assert task is not None
        assert task["state"] == "completed"

        rejected_due_at = datetime.now(UTC) + timedelta(seconds=1)
        rejected = await call(
            dispatcher,
            "task.create",
            {
                "prompt": "Reject before dispatch",
                "schedule": {"kind": "once", "at": rejected_due_at.isoformat()},
                "requires_approval": True,
            },
        )
        rejected_id = rejected["task_id"]
        response = await call(dispatcher, "task.reject", {"task_id": rejected_id})
        assert response["rejected"] is True
        assert backend.tasks.get_task(rejected_id)["state"] == "cancelled"
        assert runner.calls == ["Run only after review"]
    finally:
        await backend.stop()


async def test_task_pause_resume_and_history_dispatch(tmp_path: Path) -> None:
    runner = FakeRunner(reply="resumed result")
    backend = make_backend(tmp_path, runner=runner)
    dispatcher = Dispatcher(backend)
    try:
        await backend.start()
        created = await call(
            dispatcher,
            "task.create",
            {
                "prompt": "pause and resume safely",
                "schedule": {
                    "kind": "once",
                    "at": (datetime.now(UTC) + timedelta(hours=1)).isoformat(),
                },
                "requires_approval": True,
            },
        )
        task_id = created["task_id"]
        assert (await call(dispatcher, "task.approve", {"task_id": task_id}))["approved"]
        assert (await call(dispatcher, "task.pause", {"task_id": task_id}))["paused"]
        assert backend.tasks.get_task(task_id)["state"] == "paused"

        history = await call(dispatcher, "task.history", {"task_id": task_id, "limit": 10})
        assert [event["to_state"] for event in history["events"]] == [
            "waiting_approval",
            "pending",
            "paused",
        ]
        assert all("reason" in event for event in history["events"])

        assert (await call(dispatcher, "task.resume", {"task_id": task_id}))["resumed"]
        for _ in range(100):
            task = backend.tasks.get_task(task_id)
            if task is not None and task["state"] == "completed":
                break
            await asyncio.sleep(0.01)
        assert task is not None and task["state"] == "completed"
        assert task["last_result"] == "resumed result"

        invalid_history = await call_raw(
            dispatcher,
            "task.history",
            {"task_id": task_id, "limit": 0},
        )
        assert invalid_history.error is not None
        assert invalid_history.error.code == "INVALID_PARAMS"
    finally:
        await backend.stop()


async def test_task_retry_dispatch_requires_explicit_side_effect_consent(tmp_path: Path) -> None:
    runner = FakeRunner(reply="retried result")
    backend = make_backend(tmp_path, runner=runner)
    dispatcher = Dispatcher(backend)
    now = datetime.now(UTC)
    task_id = backend.tasks.create_task(
        prompt="retry after final failure",
        schedule={"kind": "once", "at": now.isoformat()},
        runner="agent",
        max_attempts=1,
        retry_on_failure=False,
        now=now,
    )
    assert len(backend.tasks.claim_due(now + timedelta(seconds=1))) == 1
    backend.tasks.fail_task(task_id, "original run failed", now=now + timedelta(seconds=1))
    try:
        await backend.start()
        denied = await call_raw(dispatcher, "task.retry", {"task_id": task_id})
        assert denied.error is not None
        assert denied.error.code == "INVALID_PARAMS"
        assert backend.tasks.get_task(task_id)["state"] == "failed"

        retried = await call(
            dispatcher,
            "task.retry",
            {"task_id": task_id, "allow_side_effects": True},
        )
        assert retried["retried"] is True
        for _ in range(100):
            task = backend.tasks.get_task(task_id)
            if task is not None and task["state"] == "completed":
                break
            await asyncio.sleep(0.01)
        assert task is not None and task["state"] == "completed"
        assert task["last_result"] == "retried result"
        assert runner.calls == ["retry after final failure"]
    finally:
        await backend.stop()


async def test_task_pause_rejects_a_running_one_time_task(tmp_path: Path) -> None:
    backend = make_backend(tmp_path)
    dispatcher = Dispatcher(backend)
    now = datetime.now(UTC)
    task_id = backend.tasks.create_task(
        prompt="one-time running task",
        schedule={"kind": "once", "at": now.isoformat()},
        runner="agent",
        now=now,
    )
    assert len(backend.tasks.claim_due(now + timedelta(seconds=1))) == 1
    try:
        response = await call_raw(dispatcher, "task.pause", {"task_id": task_id})
        assert response.error is not None
        assert response.error.code == "INVALID_PARAMS"
    finally:
        backend.shutdown()


async def test_task_dispatch_accepts_supported_recurrence_schedules_and_rejects_bad_fields(
    tmp_path: Path,
) -> None:
    backend = make_backend(tmp_path, runner=FakeRunner())
    dispatcher = Dispatcher(backend)
    now = datetime.now(UTC)
    due_at = (now + timedelta(seconds=2)).isoformat()
    schedules = [
        {"kind": "once", "at": due_at},
        {
            "kind": "interval",
            "anchor": due_at,
            "interval_seconds": 3600,
            "until": (now + timedelta(days=2)).isoformat(),
        },
        {
            "kind": "daily",
            "at": "09:30",
            "timezone": "UTC",
            "until": (now + timedelta(days=2)).isoformat(),
        },
        {
            "kind": "weekly",
            "at": "09:30",
            "weekday": 0,
            "timezone": "UTC",
        },
    ]
    try:
        await backend.start()
        created = [
            await call(
                dispatcher,
                "task.create",
                {
                    "prompt": f"schedule {index}",
                    "schedule": schedule,
                    "requires_approval": True,
                },
            )
            for index, schedule in enumerate(schedules)
        ]
        assert [item["task"]["state"] for item in created] == ["waiting_approval"] * 4
        assert len(await backend.task_list(limit=10)) == 4

        invalid_schedules = [
            {"kind": "once", "at": "2026-12-27T09:00:00"},
            {"kind": "interval", "anchor": due_at, "interval_seconds": True},
            {
                "kind": "interval",
                "anchor": due_at,
                "interval_seconds": 60,
                "until": (now - timedelta(seconds=1)).isoformat(),
            },
            {"kind": "daily", "at": "09:30", "timezone": "No/SuchZone"},
            {"kind": "weekly", "at": "09:30", "weekday": 7},
            {"kind": "once", "at": due_at, "unexpected": True},
        ]
        for schedule in invalid_schedules:
            response = await call_raw(
                dispatcher,
                "task.create",
                {
                    "prompt": "must not be created",
                    "schedule": schedule,
                },
            )
            assert response.error is not None
            assert response.error.code == "INVALID_PARAMS"
        assert len(await backend.task_list(limit=10)) == 4
    finally:
        await backend.stop()


async def test_task_engine_runs_background_work_without_blocking_foreground_chat(
    tmp_path: Path,
) -> None:
    task_started = asyncio.Event()
    release_task = asyncio.Event()

    class IndependentRunner:
        async def run(self, goal: str, history: list[dict], context: str) -> str:
            del history, context
            if goal == "scheduled work":
                task_started.set()
                await release_task.wait()
            return f"finished: {goal}"

    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=None,
        runner=IndependentRunner(),
    )
    now = datetime.now(UTC)
    task_id = backend.tasks.create_task(
        prompt="scheduled work",
        schedule={"kind": "once", "at": now.isoformat()},
        runner="agent",
        now=now,
    )
    try:
        await backend.start()
        assert backend.task_engine_active is True
        await asyncio.wait_for(task_started.wait(), timeout=1)

        chat_result = await asyncio.wait_for(
            backend.chat_send(
                "foreground chat",
                conversation_id=None,
                include_memory=False,
                execution_id="foreground-chat",
            ),
            timeout=1,
        )
        assert chat_result["reply"] == "finished: foreground chat"
        assert backend.tasks.get_task(task_id)["state"] == "running"

        release_task.set()
        for _ in range(100):
            task = backend.tasks.get_task(task_id)
            if task is not None and task["state"] == "completed":
                break
            await asyncio.sleep(0.01)
        assert task is not None
        assert task["state"] == "completed"
        assert task["last_result"] == "finished: scheduled work"
    finally:
        release_task.set()
        await backend.stop()


async def test_task_engine_cancellation_stops_the_active_agent_call(tmp_path: Path) -> None:
    task_started = asyncio.Event()
    runner_cancelled = asyncio.Event()

    class CancellableRunner:
        async def run(self, goal: str, history: list[dict], context: str) -> str:
            del goal, history, context
            task_started.set()
            try:
                await asyncio.Event().wait()
            except asyncio.CancelledError:
                runner_cancelled.set()
                raise

    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=None,
        runner=CancellableRunner(),
    )
    now = datetime.now(UTC)
    task_id = backend.tasks.create_task(
        prompt="cancel me",
        schedule={"kind": "once", "at": now.isoformat()},
        runner="agent",
        now=now,
    )
    try:
        await backend.start()
        await asyncio.wait_for(task_started.wait(), timeout=1)
        assert await backend.task_cancel(task_id)
        await asyncio.wait_for(runner_cancelled.wait(), timeout=1.5)
        for _ in range(100):
            task = backend.tasks.get_task(task_id)
            if task is not None and task["state"] == "cancelled":
                break
            await asyncio.sleep(0.01)
        assert task is not None
        assert task["state"] == "cancelled"
    finally:
        await backend.stop()


async def test_backend_restart_marks_claimed_tasks_interrupted_without_replay(
    tmp_path: Path,
) -> None:
    db_path = tmp_path / "reactor.db"
    initial = Backend(db_path=db_path, config_path=None, runner=FakeRunner())
    now = datetime.now(UTC)
    task_id = initial.tasks.create_task(
        prompt="possible external side effect",
        schedule={"kind": "once", "at": now.isoformat()},
        runner="agent",
        now=now,
    )
    assert initial.tasks.claim_due(now, limit=1)[0]["id"] == task_id
    initial.shutdown()

    runner = FakeRunner()
    restarted = Backend(db_path=db_path, config_path=None, runner=runner)
    try:
        await restarted.start()
        for _ in range(100):
            task = restarted.tasks.get_task(task_id)
            if task is not None and task["state"] == "interrupted":
                break
            await asyncio.sleep(0.01)
        assert task is not None
        assert task["state"] == "interrupted"
        assert runner.calls == []
    finally:
        await restarted.stop()


async def test_provider_readiness_reports_missing_credentials_and_stream_capability(
    tmp_path: Path,
) -> None:
    config_path = write_config(
        tmp_path,
        {
            "models": {
                "default": {
                    "provider": "openrouter",
                    "model": "configured-model",
                    "api_key_env": "TEST_OPENROUTER_KEY",
                    "capabilities": {"streaming": False},
                }
            }
        },
    )
    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=str(config_path),
        runner=StreamingRunner(),
        env={},
        load_env_file=False,
    )
    try:
        status = await backend.provider_status()
        assert status["configured"] is True
        assert status["has_api_key"] is False
        assert status["agent_runtime_available"] is True
        assert status["streaming"] is False
        assert status["api_key_env"] == "TEST_OPENROUTER_KEY"
    finally:
        backend.shutdown()

    class DisabledStreamingRunner(StreamingRunner):
        supports_streaming = False

    backend = Backend(
        db_path=tmp_path / "no-stream.db",
        config_path=str(config_path),
        runner=DisabledStreamingRunner(),
        env={},
        load_env_file=False,
    )
    try:
        assert backend.streaming is False
        assert (await backend.provider_status())["streaming"] is False
    finally:
        backend.shutdown()


async def test_default_desktop_budget_never_raises_a_lower_yaml_limit(tmp_path: Path) -> None:
    config_path = write_config(tmp_path, {"execution": {"max_usd": 0.05}})
    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=str(config_path),
        env={},
        load_env_file=False,
    )
    try:
        status = await backend.provider_status()
        assert status["max_usd"] == 0.05
        runner = backend.chat._runner
        assert isinstance(runner, AgentTurnRunner)
        assert runner._max_usd == 0.05

        rejected = await call_raw(
            Dispatcher(backend),
            "provider.configure",
            {
                "provider": "compatible",
                "model": "workspace-model",
                "base_url": "https://models.example.test/v1",
                "max_usd": 0.1,
            },
        )
        assert rejected.error is not None
        assert rejected.error.code == "INVALID_PARAMS"
        assert backend.store.get_app_settings().get("provider_profile") is None
    finally:
        backend.shutdown()


async def test_provider_profile_is_saved_and_reconfigures_the_agent_runner(
    tmp_path: Path,
) -> None:
    config_path = write_config(
        tmp_path,
        {"models": {"default": {"capabilities": {"streaming": False}}}},
    )
    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=str(config_path),
        env={},
        load_env_file=False,
    )
    dispatcher = Dispatcher(backend)
    try:
        configured = await call(
            dispatcher,
            "provider.configure",
            {
                "provider": "compatible",
                "model": "workspace-model",
                "base_url": "https://models.example.test/v1",
                "max_usd": 0.1,
            },
        )
        assert configured["provider"] == "compatible"
        assert configured["model"] == "workspace-model"
        assert configured["base_url"] == "https://models.example.test/v1"
        assert configured["api_key_env"] == "AI_API_KEY"
        assert configured["max_usd"] == 0.1

        runner = backend.chat._runner
        assert isinstance(runner, AgentTurnRunner)
        runtime = runner._ensure_runtime()
        model = runtime.config.models[runtime.config.default_model]
        assert model.provider.value == "custom"
        assert model.model == "workspace-model"
        assert model.resolved_base_url == "https://models.example.test/v1"
        assert model.resolved_api_key_env == "AI_API_KEY"
        assert model.capabilities.streaming is False
        assert runner._max_usd == 0.1
        assert backend.store.get_app_settings()["provider_profile"] == {
            "provider": "compatible",
            "model": "workspace-model",
            "base_url": "https://models.example.test/v1",
            "max_usd": 0.1,
        }
    finally:
        backend.shutdown()

    write_config(tmp_path, {"execution": {"max_usd": 0.05}})
    restarted = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=str(config_path),
        env={},
        load_env_file=False,
    )
    try:
        status = await restarted.provider_status()
        assert status["provider"] == "compatible"
        assert status["model"] == "workspace-model"
        assert status["base_url"] == "https://models.example.test/v1"
        assert status["max_usd"] == 0.05
        runner = restarted.chat._runner
        assert isinstance(runner, AgentTurnRunner)
        model = runner._ensure_runtime().config.models["default"]
        assert model.model == "workspace-model"
        assert runner._max_usd == 0.05
    finally:
        restarted.shutdown()


async def test_provider_profile_rejects_insecure_remote_urls_and_active_chat_updates(
    tmp_path: Path,
) -> None:
    runner = FakeRunner(delay=0.05)
    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=None,
        runner=runner,
    )
    dispatcher = Dispatcher(backend)
    try:
        insecure = await call_raw(
            dispatcher,
            "provider.configure",
            {
                "provider": "compatible",
                "model": "workspace-model",
                "base_url": "http://models.example.test/v1",
                "max_usd": 0.1,
            },
        )
        assert insecure.error is not None
        assert insecure.error.code == "INVALID_PARAMS"
        assert backend.store.get_app_settings().get("provider_profile") is None

        chat = asyncio.create_task(
            call(dispatcher, "chat.send", {"text": "wait for the answer"}, "active-chat")
        )
        for _ in range(100):
            if runner.calls:
                break
            await asyncio.sleep(0.001)
        assert runner.calls == ["wait for the answer"]
        while_active = await call_raw(
            dispatcher,
            "provider.configure",
            {
                "provider": "compatible",
                "model": "workspace-model",
                "base_url": "https://models.example.test/v1",
                "max_usd": 0.1,
            },
        )
        assert while_active.error is not None
        assert while_active.error.code == "INVALID_PARAMS"
        assert backend.store.get_app_settings().get("provider_profile") is None
        await chat
    finally:
        backend.shutdown()


async def test_provider_profile_rejects_embedded_endpoint_credentials(tmp_path: Path) -> None:
    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=None,
        runner=FakeRunner(),
    )
    dispatcher = Dispatcher(backend)
    try:
        rejected = await call_raw(
            dispatcher,
            "provider.configure",
            {
                "provider": "compatible",
                "model": "workspace-model",
                "base_url": "https://user:password@models.example.test/v1",
                "max_usd": 0.1,
            },
        )
        assert rejected.error is not None
        assert rejected.error.code == "INVALID_PARAMS"
        assert backend.store.get_app_settings().get("provider_profile") is None
    finally:
        backend.shutdown()


async def test_provider_profile_can_initialize_without_a_yaml_config(tmp_path: Path) -> None:
    config_path = tmp_path / "first-run" / "reactor.yaml"
    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=str(config_path),
        env={},
        load_env_file=False,
    )
    dispatcher = Dispatcher(backend)
    try:
        status = await call(
            dispatcher,
            "provider.configure",
            {
                "provider": "openrouter",
                "model": "deepseek/deepseek-v4.1-flash-1214",
                "base_url": None,
                "max_usd": 0.25,
            },
        )
        assert status["configured"] is True
        assert status["provider"] == "openrouter"
        assert status["api_key_env"] == "AI_API_KEY"
        assert status["base_url"] == "https://openrouter.ai/api/v1"
        assert not config_path.exists()

        runner = backend.chat._runner
        assert isinstance(runner, AgentTurnRunner)
        model = runner._ensure_runtime().config.models["default"]
        assert model.provider.value == "openrouter"
        assert model.model == "deepseek/deepseek-v4.1-flash-1214"
        assert model.resolved_base_url == "https://openrouter.ai/api/v1"
    finally:
        backend.shutdown()


async def test_profile_change_hydrates_the_new_credential_reference_from_the_vault(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    stored = {"ReActor Desktop:AI_API_KEY": "test-only-vault-value"}
    keyring = types.ModuleType("keyring")
    keyring.core = types.SimpleNamespace(recommended=lambda backend: True)
    keyring.get_keyring = lambda: object()
    keyring.get_password = lambda service, username: stored.get(f"{service}:{username}")
    keyring.set_password = lambda service, username, password: stored.__setitem__(
        f"{service}:{username}", password
    )
    keyring.delete_password = lambda service, username: stored.pop(f"{service}:{username}")
    monkeypatch.setitem(sys.modules, "keyring", keyring)

    config_path = write_config(tmp_path)
    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=str(config_path),
        runner=FakeRunner(),
        env={},
        load_env_file=False,
    )
    dispatcher = Dispatcher(backend)
    try:
        assert (await backend.provider_status())["has_api_key"] is False
        status = await call(
            dispatcher,
            "provider.configure",
            {
                "provider": "openrouter",
                "model": "configured-model",
                "base_url": None,
                "max_usd": 0.1,
            },
        )
        assert status["has_api_key"] is True
        assert status["credential_in_vault"] is True
        assert "test-only-vault-value" not in repr(backend.store.get_app_settings())
    finally:
        backend.shutdown()


async def test_provider_credentials_use_the_os_vault_and_can_be_removed(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    stored: dict[str, str] = {}
    keyring = types.ModuleType("keyring")
    keyring.core = types.SimpleNamespace(recommended=lambda backend: True)
    keyring.get_keyring = lambda: object()
    keyring.get_password = lambda service, username: stored.get(f"{service}:{username}")
    keyring.set_password = lambda service, username, password: stored.__setitem__(
        f"{service}:{username}", password
    )
    keyring.delete_password = lambda service, username: stored.pop(f"{service}:{username}")
    monkeypatch.setitem(sys.modules, "keyring", keyring)

    config_path = write_config(
        tmp_path,
        {
            "models": {
                "default": {
                    "provider": "openrouter",
                    "model": "configured-model",
                    "api_key_env": "TEST_PROVIDER_KEY",
                }
            }
        },
    )
    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=str(config_path),
        runner=FakeRunner(),
        env={},
        load_env_file=False,
    )
    dispatcher = Dispatcher(backend)
    try:
        before = await call(dispatcher, "provider.status", {})
        assert before["credential_store_available"] is True
        assert before["has_api_key"] is False

        saved = await call(
            dispatcher,
            "provider.credential.set",
            {"secret": "test-only synthetic credential"},
        )
        assert saved == {"stored": True, "api_key_env": "TEST_PROVIDER_KEY"}
        assert len(stored) == 1
        backend.shutdown()
        backend = Backend(
            db_path=tmp_path / "reactor.db",
            config_path=str(config_path),
            runner=FakeRunner(),
            env={},
            load_env_file=False,
        )
        dispatcher = Dispatcher(backend)
        after = await call(dispatcher, "provider.status", {})
        assert after["has_api_key"] is True

        removed = await call(dispatcher, "provider.credential.delete", {})
        assert removed == {"deleted": True, "api_key_env": "TEST_PROVIDER_KEY"}
        assert stored == {}
        assert (await call(dispatcher, "provider.status", {}))["has_api_key"] is False
    finally:
        backend.shutdown()


async def test_provider_vault_credential_uses_inherited_desktop_environment(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    stored: dict[str, str] = {}
    keyring = types.ModuleType("keyring")
    keyring.core = types.SimpleNamespace(recommended=lambda backend: True)
    keyring.get_keyring = lambda: object()
    keyring.get_password = lambda service, username: stored.get(f"{service}:{username}")
    keyring.set_password = lambda service, username, password: stored.__setitem__(
        f"{service}:{username}", password
    )
    keyring.delete_password = lambda service, username: stored.pop(f"{service}:{username}")
    monkeypatch.setitem(sys.modules, "keyring", keyring)
    monkeypatch.delenv("TEST_PROVIDER_KEY", raising=False)
    monkeypatch.setenv("AI_PROVIDER", "")

    config_path = write_config(
        tmp_path,
        {
            "models": {
                "default": {
                    "provider": "openrouter",
                    "model": "configured-model",
                    "api_key_env": "TEST_PROVIDER_KEY",
                }
            }
        },
    )
    backend = Backend(
        db_path=tmp_path / "reactor.db",
        config_path=str(config_path),
        runner=FakeRunner(),
        env=None,
        load_env_file=False,
    )
    dispatcher = Dispatcher(backend)
    try:
        saved = await call(
            dispatcher,
            "provider.credential.set",
            {"secret": "test-only inherited-env credential"},
        )
        assert saved == {"stored": True, "api_key_env": "TEST_PROVIDER_KEY"}
        assert len(stored) == 1
        assert backend._credential_environment().get("TEST_PROVIDER_KEY") is not None
        assert os.environ.get("TEST_PROVIDER_KEY") is not None
        assert (await call(dispatcher, "provider.status", {}))["has_api_key"] is True

        await call(dispatcher, "provider.credential.delete", {})
        assert "TEST_PROVIDER_KEY" not in os.environ
        assert (await call(dispatcher, "provider.status", {}))["has_api_key"] is False

        monkeypatch.setenv("TEST_PROVIDER_KEY", "test-only process credential")
        previous = Backend(
            db_path=tmp_path / "reactor.db",
            config_path=str(config_path),
            runner=FakeRunner(),
            env=None,
            load_env_file=False,
        )
        previous_dispatcher = Dispatcher(previous)
        try:
            await call(
                previous_dispatcher,
                "provider.credential.set",
                {"secret": "test-only replacement credential"},
            )
            await call(previous_dispatcher, "provider.credential.delete", {})
            assert os.environ["TEST_PROVIDER_KEY"] == "test-only process credential"
            status = await call(previous_dispatcher, "provider.status", {})
            assert status["has_api_key"] is True
            assert status["credential_in_vault"] is False
        finally:
            previous.shutdown()
    finally:
        backend.shutdown()


def test_protocol_rejects_version_unknown_fields_and_oversize() -> None:
    request = parse_request(
        json.dumps(
            {
                "protocol_version": 1,
                "id": "1",
                "method": "system.hello",
                "params": {},
            }
        )
    )
    assert request.method == "system.hello"

    with pytest.raises(ProtocolError):
        parse_request(
            json.dumps(
                {
                    "protocol_version": 2,
                    "id": "1",
                    "method": "system.hello",
                    "params": {},
                }
            )
        )
    with pytest.raises(ProtocolError):
        parse_request(
            json.dumps(
                {
                    "protocol_version": 1,
                    "id": "1",
                    "method": "system.hello",
                    "params": {},
                    "extra": True,
                }
            )
        )
    with pytest.raises(Exception) as excinfo:
        parse_request("x" * (MAX_MESSAGE_BYTES + 1))
    assert "maximum size" in str(excinfo.value)


def test_fail_envelope_is_structured() -> None:
    response = fail("bad", "METHOD_NOT_FOUND", "nope", data={"method": "x"})
    assert response.id == "bad"
    assert response.error is not None
    assert response.error.code == "METHOD_NOT_FOUND"


async def test_sidecar_subprocess_roundtrip(tmp_path: Path) -> None:
    env = os.environ.copy()
    env["REACTOR_DATA_DIR"] = str(tmp_path / "data")
    env["PYTHONPATH"] = SOURCE_ROOT
    process = await asyncio.create_subprocess_exec(
        sys.executable,
        "-m",
        "reactmcp.desktop.entrypoint",
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        env=env,
    )
    assert process.stdin is not None and process.stdout is not None

    async def request(method: str, params: dict, request_id: str) -> dict:
        process.stdin.write(
            (
                json.dumps(
                    {"protocol_version": 1, "id": request_id, "method": method, "params": params}
                )
                + "\n"
            ).encode()
        )
        await process.stdin.drain()
        while True:
            line = await asyncio.wait_for(process.stdout.readline(), timeout=10)
            response = json.loads(line)
            if response.get("type") == "response" and response.get("id") == request_id:
                return response

    try:
        hello = await request("system.hello", {}, "hello-1")
        assert hello["id"] == "hello-1"
        assert hello["result"]["protocol_version"] == 1

        ready_events = 0
        while ready_events == 0:
            line = await asyncio.wait_for(process.stdout.readline(), timeout=5)
            if not line:
                break
            message = json.loads(line)
            if message.get("event") == "system.ready":
                ready_events += 1
        assert ready_events == 1
        try:
            line = await asyncio.wait_for(process.stdout.readline(), timeout=0.1)
        except TimeoutError:
            line = b""
        assert not line or json.loads(line).get("event") != "system.ready"

        listing = await request("chat.conversations.list", {}, "list-1")
        assert listing["result"]["conversations"] == []

        shutdown = await request("system.shutdown", {}, "shutdown-1")
        assert shutdown["result"] == {"shutdown": True}
    finally:
        if process.stdin is not None and not process.stdin.is_closing():
            process.stdin.close()
        await asyncio.wait_for(process.wait(), timeout=5)
