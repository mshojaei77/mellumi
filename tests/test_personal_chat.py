"""Chat session, context assembly and runtime adapter tests."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import pytest

from reactmcp.personal import AgentTurnRunner, ChatService, PersonalStore
from reactmcp.personal.sessions import render_context


class FakeRunner:
    def __init__(self, reply: str | None = None, *, fail: bool = False) -> None:
        self.calls: list[tuple[str, list[dict], str]] = []
        self._reply = reply
        self._fail = fail

    async def run(self, goal: str, history: list[dict], context: str) -> str:
        self.calls.append((goal, history, context))
        if self._fail:
            raise RuntimeError("model unavailable")
        return self._reply or f"reply:{goal}"


async def test_turn_persists_history_and_memory_context(tmp_path: Path) -> None:
    store = PersonalStore(tmp_path / "chat.db")
    runner = FakeRunner()
    service = ChatService(store, runner, history_limit=5, memory_limit=5)
    conversation_id = service.new_conversation("Ada")

    store.add_memory("preference", "Ada prefers concise answers")

    first = await service.send(conversation_id, "Hi, I'm Ada")
    assert first.reply == "reply:Hi, I'm Ada"
    assert first.memory_ids == ()
    assert [message["role"] for message in service.history(conversation_id)] == [
        "user",
        "assistant",
    ]

    second = await service.send(conversation_id, "Ada")
    assert second.reply == "reply:Ada"
    assert second.memory_ids  # FTS should surface the stored preference
    goal, history, context = runner.calls[-1]
    assert goal == "Ada"
    assert [message["role"] for message in history] == ["user", "assistant"]
    assert history[-1]["content"] == "reply:Hi, I'm Ada"
    assert "Ada prefers concise answers" in context
    assert "Hi, I'm Ada" in context

    provenance = store.list_messages(conversation_id)[-1]["provenance"]
    assert provenance["kind"] == "assistant_reply"
    assert set(second.memory_ids) <= set(provenance["memory_ids"])
    store.close()


async def test_context_is_bounded_and_marked(tmp_path: Path) -> None:
    store = PersonalStore(tmp_path / "chat.db")
    runner = FakeRunner(reply="ok")
    service = ChatService(
        store,
        runner,
        history_limit=2,
        max_context_chars=300,
        memory_limit=5,
    )
    conversation_id = service.new_conversation()
    store.add_memory("fact", "short question " + "x" * 2000)

    result = await service.send(conversation_id, "short question")

    assert result.context_truncated is True
    assert result.context_chars <= 300
    assert "truncated" in runner.calls[-1][2]
    store.close()


def test_render_context_never_exceeds_limit() -> None:
    history = [{"role": "user", "content": "u" * 1000}]
    memories = [{"kind": "fact", "content": "m" * 1000}]
    rendered, truncated = render_context(history, memories, max_chars=200)
    assert truncated is True
    assert len(rendered) <= 200
    assert "truncated" in rendered


async def test_runner_failure_leaves_no_assistant_message(tmp_path: Path) -> None:
    store = PersonalStore(tmp_path / "chat.db")
    service = ChatService(store, FakeRunner(fail=True))
    conversation_id = service.new_conversation()

    with pytest.raises(RuntimeError, match="model unavailable"):
        await service.send(conversation_id, "hello")

    messages = store.list_messages(conversation_id)
    assert [message["role"] for message in messages] == ["user"]
    assert messages[0]["content"] == "hello"
    assert messages[0]["provenance"]["status"] == "failed"
    store.close()


async def test_chat_acceptance_callback_runs_after_user_turn_is_durable(
    tmp_path: Path,
) -> None:
    store = PersonalStore(tmp_path / "accepted-chat.db")
    conversation_id = store.create_conversation("Acceptance")
    accepted_ids: list[str] = []

    class AcceptanceRunner(FakeRunner):
        async def run(self, goal: str, history: list[dict], context: str) -> str:
            assert accepted_ids
            assert any(
                message["id"] == accepted_ids[0]
                and message["role"] == "user"
                and message["content"] == goal
                for message in store.list_messages(conversation_id)
            )
            return await super().run(goal, history, context)

    service = ChatService(store, AcceptanceRunner())
    result = await service.send(
        conversation_id,
        "Keep this request",
        on_accepted=accepted_ids.append,
    )

    assert accepted_ids == [result.user_message_id]
    store.close()


async def test_empty_input_is_rejected_without_writes(tmp_path: Path) -> None:
    store = PersonalStore(tmp_path / "chat.db")
    service = ChatService(store, FakeRunner())
    conversation_id = service.new_conversation()

    with pytest.raises(ValueError, match="must not be empty"):
        await service.send(conversation_id, "   ")

    assert store.list_messages(conversation_id) == []
    store.close()


async def test_conversation_delete_removes_messages(tmp_path: Path) -> None:
    store = PersonalStore(tmp_path / "chat.db")
    service = ChatService(store, FakeRunner())
    first = service.new_conversation("One")
    second = service.new_conversation("Two")
    await service.send(first, "hello")

    assert service.conversations(limit=10)[0]["id"] in {first, second}
    assert store.delete_conversation(first) is True
    assert store.list_messages(first) == []
    assert store.get_conversation(second) is not None
    store.close()


async def test_agent_runner_composes_context_into_prompt() -> None:
    class FakeRuntime:
        def __init__(self) -> None:
            self.prompts: list[str] = []

        async def run(self, prompt: str, **kwargs: object) -> SimpleNamespace:
            self.prompts.append(prompt)
            return SimpleNamespace(answer="done", status="ok")

    runtime = FakeRuntime()
    runner = AgentTurnRunner()
    runner._runtime = runtime  # injected; no model/network in this test

    reply = await runner.run(
        "what next?",
        [{"role": "user", "content": "previous"}],
        "Conversation so far:\nuser: previous",
    )

    assert reply == "done"
    assert runtime.prompts == ["Conversation so far:\nuser: previous\n\nUser: what next?"]


async def test_agent_runner_forwards_approval_context_to_runtime() -> None:
    class FakeRuntime:
        def __init__(self) -> None:
            self.options: dict[str, object] = {}

        async def run(self, prompt: str, **kwargs: object) -> SimpleNamespace:
            del prompt
            self.options = kwargs
            return SimpleNamespace(answer="approved path", status="ok")

    runtime = FakeRuntime()
    runner = AgentTurnRunner()
    runner._runtime = runtime

    async def approval_handler(_request: object) -> bool:
        return True

    reply = await runner.run_with_approval(
        "write a report",
        [],
        "",
        execution_id="execution-456",
        approval_handler=approval_handler,
    )

    assert reply == "approved path"
    assert runtime.options["run_id"] == "execution-456"
    assert runtime.options["approval_handler"] is approval_handler


async def test_chat_service_passes_execution_bound_approval_context() -> None:
    class ApprovalRunner(FakeRunner):
        def __init__(self) -> None:
            super().__init__()
            self.approval_context: tuple[str, object] | None = None

        async def run_with_approval(
            self,
            goal: str,
            history: list[dict[str, Any]],
            context: str,
            *,
            execution_id: str,
            approval_handler: object,
        ) -> str:
            self.approval_context = (execution_id, approval_handler)
            return await self.run(goal, history, context)

    store = PersonalStore(":memory:")
    runner = ApprovalRunner()
    service = ChatService(store, runner)
    conversation = service.new_conversation("Approval context")

    async def approval_handler(_request: object) -> bool:
        return True

    await service.send(
        conversation,
        "Do something",
        execution_id="execution-123",
        approval_handler=approval_handler,
    )

    assert runner.approval_context == ("execution-123", approval_handler)
    store.close()


async def test_agent_runner_closes_owned_runtime() -> None:
    class ClosableRuntime:
        def __init__(self) -> None:
            self.close_calls = 0

        async def aclose(self) -> None:
            self.close_calls += 1

    runtime = ClosableRuntime()
    runner = AgentTurnRunner()
    runner._runtime = runtime

    await runner.aclose()

    assert runtime.close_calls == 1


async def test_agent_runner_raises_on_empty_answer() -> None:
    class EmptyRuntime:
        async def run(self, prompt: str, **kwargs: object) -> SimpleNamespace:
            return SimpleNamespace(answer="", status="needs_review")

    runner = AgentTurnRunner()
    runner._runtime = EmptyRuntime()

    with pytest.raises(RuntimeError, match="no answer"):
        await runner.run("hi", [], "ctx")


async def test_agent_runner_streams_only_public_text_blocks() -> None:
    class FakeRuntime:
        async def run(self, prompt: str, **kwargs: Any) -> SimpleNamespace:
            del prompt
            observer = kwargs["observer"]
            observer.on_llm_new_token(
                "private reasoningvisible",
                chunk=SimpleNamespace(
                    message=SimpleNamespace(
                        content=[
                            {"type": "reasoning", "reasoning": "private reasoning"},
                            {"type": "text", "text": "visible"},
                        ],
                        tool_call_chunks=[],
                    )
                ),
                run_id=UUID(int=1),
            )
            observer.on_llm_new_token(
                '{"query":"private tool arguments"}',
                chunk=SimpleNamespace(
                    message=SimpleNamespace(
                        content='{"query":"private tool arguments"}',
                        tool_call_chunks=[{"args": '{"query":"private tool arguments"}'}],
                    )
                ),
                run_id=UUID(int=2),
            )
            observer.on_llm_new_token("unstructured token", run_id=UUID(int=3))
            return SimpleNamespace(answer="visible final answer", status="ok")

    runner = AgentTurnRunner()
    runner._runtime = FakeRuntime()
    deltas: list[str] = []

    answer = await runner.run_stream("hello", [], "ctx", on_delta=deltas.append)

    assert answer == "visible final answer"
    assert deltas == ["visible"]


async def test_agent_runner_maps_provider_failures_without_raw_details() -> None:
    class FailedRuntime:
        async def run(self, prompt: str, **kwargs: Any) -> SimpleNamespace:
            del prompt, kwargs
            return SimpleNamespace(
                answer="",
                status="error",
                error="APIConnectionError: provider body may contain a credential",
            )

    runner = AgentTurnRunner()
    runner._runtime = FailedRuntime()

    with pytest.raises(RuntimeError, match="Could not connect") as failure:
        await runner.run_stream("hello", [], "ctx", on_delta=lambda _delta: None)
    assert "credential" not in str(failure.value)


async def test_agent_runner_maps_runtime_timeout_without_provider_details() -> None:
    class TimedOutRuntime:
        async def run(self, prompt: str, **kwargs: Any) -> SimpleNamespace:
            del prompt, kwargs
            return SimpleNamespace(
                answer="",
                status="error",
                error="Run timed out after 300s",
            )

    runner = AgentTurnRunner()
    runner._runtime = TimedOutRuntime()

    with pytest.raises(RuntimeError, match="request timed out") as failure:
        await runner.run_stream("hello", [], "ctx", on_delta=lambda _delta: None)
    assert "300s" not in str(failure.value)
