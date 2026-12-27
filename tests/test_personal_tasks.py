"""Persistent task scheduling, retries, approvals and safe recovery."""

from __future__ import annotations

import asyncio
import threading
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from reactmcp.personal import TaskEngine, TaskStore, compute_next_run

UTC = UTC
NOW = datetime(2026, 1, 1, 12, 0, tzinfo=UTC)


class Clock:
    def __init__(self, now: datetime = NOW) -> None:
        self.now = now

    def __call__(self) -> datetime:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now = self.now + timedelta(seconds=seconds)


def make_store(tmp_path: Path) -> TaskStore:
    return TaskStore(tmp_path / "tasks.db")


def once_at(at: datetime) -> dict:
    return {"kind": "once", "at": at.isoformat()}


async def test_once_task_runs_and_completes(tmp_path: Path) -> None:
    store = make_store(tmp_path)
    calls: list[str] = []

    async def runner(task: dict, token: object) -> str:
        calls.append(task["prompt"])
        return "done"

    task_id = store.create_task(
        prompt="write the report",
        schedule=once_at(NOW),
        runner="echo",
        now=NOW,
    )
    engine = TaskEngine(store, {"echo": runner}, now_func=clock_single(NOW))

    assert await engine.run_once() == [task_id]
    task = store.get_task(task_id)
    assert task is not None
    assert task["state"] == "completed"
    assert task["last_result"] == "done"
    assert task["attempt"] == 1
    assert calls == ["write the report"]
    events = store.list_task_events(task_id)
    assert [e["to_state"] for e in events][-1] == "completed"
    store.close()


async def test_task_completion_notifies_registered_scheduler_listeners(tmp_path: Path) -> None:
    store = make_store(tmp_path)

    async def runner(task: dict, token: object) -> str:
        return "persisted result"

    task_id = store.create_task(
        prompt="notify completion",
        schedule=once_at(NOW),
        runner="echo",
        now=NOW,
    )
    observed_states: list[str | None] = []

    def observe() -> None:
        task = store.get_task(task_id)
        observed_states.append(task["state"] if task is not None else None)

    store.add_task_wake_listener(observe)
    engine = TaskEngine(store, {"echo": runner}, now_func=clock_single(NOW))
    try:
        await engine.run_once(limit=1)
        assert observed_states == ["completed"]
    finally:
        store.remove_task_wake_listener(observe)
        store.close()


def clock_single(now: datetime) -> Callable[[], datetime]:
    return lambda: now


async def test_recurring_interval_schedules_next_run_and_respects_until(
    tmp_path: Path,
) -> None:
    store = make_store(tmp_path)
    clock = Clock(NOW)

    async def runner(task: dict, token: object) -> str:
        return "ok"

    schedule = {
        "kind": "interval",
        "anchor": NOW.isoformat(),
        "interval_seconds": 60,
        "until": (NOW + timedelta(seconds=150)).isoformat(),
    }
    task_id = store.create_task(prompt="poll", schedule=schedule, runner="echo", now=NOW)
    engine = TaskEngine(store, {"echo": runner}, now_func=clock, max_concurrency=1)

    clock.advance(60)
    assert await engine.run_once() == [task_id]
    task = store.get_task(task_id)
    assert task is not None
    assert task["state"] == "pending"
    assert datetime.fromisoformat(task["next_run_at"]) == NOW + timedelta(seconds=120)

    clock.advance(60)
    assert await engine.run_once() == [task_id]
    task = store.get_task(task_id)
    assert task is not None
    assert task["state"] == "completed"
    assert task["next_run_at"] is None
    store.close()


async def test_failures_retry_with_backoff_then_stop_at_max_attempts(
    tmp_path: Path,
) -> None:
    store = make_store(tmp_path)
    clock = Clock(NOW)
    attempts: list[int] = []

    async def runner(task: dict, token: object) -> str:
        attempts.append(task["attempt"])
        raise RuntimeError("provider down")

    task_id = store.create_task(
        prompt="flaky",
        schedule=once_at(NOW),
        runner="echo",
        max_attempts=2,
        now=NOW,
    )
    engine = TaskEngine(store, {"echo": runner}, now_func=clock)

    assert await engine.run_once() == [task_id]
    task = store.get_task(task_id)
    assert task is not None
    assert task["state"] == "pending"
    assert task["attempt"] == 1
    assert datetime.fromisoformat(task["next_run_at"]) == NOW + timedelta(seconds=2)

    # Too early: the retry must not run.
    clock.advance(1)
    assert await engine.run_once() == []

    clock.advance(2)  # now at the retry due time
    assert await engine.run_once() == [task_id]
    task = store.get_task(task_id)
    assert task is not None
    assert task["state"] == "failed"
    assert task["attempt"] == 2
    assert "provider down" in (task["last_error"] or "")
    assert attempts == [1, 2]
    store.close()


async def test_timeout_interrupted_and_resume_requires_explicit_decision(
    tmp_path: Path,
) -> None:
    store = make_store(tmp_path)
    clock = Clock(NOW)

    async def slow_runner(task: dict, token: object) -> str:
        await asyncio.sleep(5)
        return "late"

    task_id = store.create_task(
        prompt="slow",
        schedule=once_at(NOW),
        runner="echo",
        max_runtime_seconds=0.05,
        now=NOW,
    )
    engine = TaskEngine(store, {"echo": slow_runner}, now_func=clock)
    assert await engine.run_once() == [task_id]

    task = store.get_task(task_id)
    assert task is not None
    assert task["state"] == "interrupted"
    assert task["next_run_at"] is None

    # Not idempotent: implicit resume must be refused.
    with pytest.raises(ValueError, match="side effects"):
        store.resume_task(task_id, now=clock())

    assert store.resume_task(task_id, allow_side_effects=True, now=clock()) is True
    task = store.get_task(task_id)
    assert task is not None and task["state"] == "pending"

    async def fast_runner(task: dict, token: asyncio.Task) -> str:
        return "resumed"

    engine._runners["echo"] = fast_runner
    assert await engine.run_once() == [task_id]
    task = store.get_task(task_id)
    assert task is not None and task["state"] == "completed"
    store.close()


async def test_approval_gate_blocks_until_approved(tmp_path: Path) -> None:
    store = make_store(tmp_path)
    clock = Clock(NOW)
    calls: list[str] = []

    async def runner(task: dict, token: object) -> str:
        calls.append(task["prompt"])
        return "ok"

    task_id = store.create_task(
        prompt="send email",
        schedule=once_at(NOW),
        runner="echo",
        requires_approval=True,
        now=NOW,
    )
    engine = TaskEngine(store, {"echo": runner}, now_func=clock)

    assert store.get_task(task_id)["state"] == "waiting_approval"
    assert await engine.run_once() == []
    assert calls == []

    assert store.approve_task(task_id, now=clock()) is True
    assert await engine.run_once() == [task_id]
    assert calls == ["send email"]
    assert store.get_task(task_id)["state"] == "completed"
    store.close()


async def test_pause_and_cancel_pending_tasks(tmp_path: Path) -> None:
    store = make_store(tmp_path)
    clock = Clock(NOW)
    calls: list[str] = []

    async def runner(task: dict, token: object) -> str:
        calls.append(task["prompt"])
        return "ok"

    paused_id = store.create_task(prompt="pause me", schedule=once_at(NOW), runner="echo", now=NOW)
    cancelled_id = store.create_task(
        prompt="cancel me", schedule=once_at(NOW), runner="echo", now=NOW
    )
    engine = TaskEngine(store, {"echo": runner}, now_func=clock)

    assert store.pause_task(paused_id, "maintenance", now=clock()) is True
    assert store.get_task(paused_id)["state"] == "paused"
    assert store.cancel_task(cancelled_id, "no longer needed", now=clock()) is True
    assert store.get_task(cancelled_id)["state"] == "cancelled"
    assert await engine.run_once() == []
    assert calls == []

    assert store.resume_task(paused_id, now=clock()) is True
    assert await engine.run_once() == [paused_id]
    assert calls == ["pause me"]
    store.close()


def test_task_history_returns_the_latest_events_in_chronological_order(tmp_path: Path) -> None:
    store = make_store(tmp_path)
    task_id = store.create_task(
        prompt="review event history",
        schedule=once_at(NOW + timedelta(hours=1)),
        runner="echo",
        now=NOW,
    )
    store.pause_task(task_id, "first pause", now=NOW + timedelta(seconds=1))
    store.resume_task(task_id, now=NOW + timedelta(seconds=2))
    store.pause_task(task_id, "second pause", now=NOW + timedelta(seconds=3))
    store.resume_task(task_id, now=NOW + timedelta(seconds=4))

    events = store.list_task_events(task_id, limit=2)

    assert [event["to_state"] for event in events] == ["paused", "pending"]
    store.close()


def test_retry_of_failed_task_requires_side_effect_approval_when_not_idempotent(
    tmp_path: Path,
) -> None:
    store = make_store(tmp_path)
    task_id = store.create_task(
        prompt="retry after failure",
        schedule=once_at(NOW),
        runner="echo",
        max_attempts=1,
        retry_on_failure=False,
        now=NOW,
    )
    assert len(store.claim_due(NOW)) == 1
    store.fail_task(task_id, "provider request failed", now=NOW, retry_delay_seconds=0)

    with pytest.raises(ValueError, match="side effects"):
        store.retry_task(task_id, now=NOW + timedelta(seconds=1))
    assert store.get_task(task_id)["state"] == "failed"

    assert (
        store.retry_task(
            task_id,
            allow_side_effects=True,
            now=NOW + timedelta(seconds=1),
        )
        is True
    )
    task = store.get_task(task_id)
    assert task is not None
    assert task["state"] == "pending"
    assert task["attempt"] == 0
    assert task["last_error"] is None
    assert task["next_run_at"] == (NOW + timedelta(seconds=1)).isoformat()
    store.close()


def test_idempotent_failed_task_can_be_retried_without_side_effect_approval(
    tmp_path: Path,
) -> None:
    store = make_store(tmp_path)
    task_id = store.create_task(
        prompt="retry idempotent work",
        schedule=once_at(NOW),
        runner="echo",
        max_attempts=1,
        retry_on_failure=False,
        idempotent=True,
        now=NOW,
    )
    assert len(store.claim_due(NOW)) == 1
    store.fail_task(task_id, "temporary local failure", now=NOW)

    assert store.retry_task(task_id, now=NOW + timedelta(seconds=1)) is True
    task = store.get_task(task_id)
    assert task is not None
    assert task["state"] == "pending"
    assert task["attempt"] == 0
    store.close()


async def test_claim_is_atomic_and_does_not_double_execute(tmp_path: Path) -> None:
    store = make_store(tmp_path)
    for index in range(3):
        store.create_task(
            prompt=f"task {index}",
            schedule=once_at(NOW),
            runner="echo",
            now=NOW,
        )

    first = store.claim_due(NOW, limit=2)
    second = store.claim_due(NOW, limit=2)
    assert len(first) == 2
    assert len(second) == 1
    assert {task["id"] for task in first}.isdisjoint({task["id"] for task in second})
    assert len({task["id"] for task in first + second}) == 3
    store.close()


async def test_concurrent_store_connections_atomically_claim_disjoint_tasks(
    tmp_path: Path,
) -> None:
    store = make_store(tmp_path)
    other_store = TaskStore(store.path)
    for index in range(20):
        store.create_task(
            prompt=f"concurrent-{index}",
            schedule=once_at(NOW),
            runner="echo",
            now=NOW,
        )
    barrier = threading.Barrier(2)

    def claim_batch(task_store: TaskStore) -> list[dict]:
        barrier.wait(timeout=2)
        return task_store.claim_due(NOW, limit=10)

    try:
        first, second = await asyncio.gather(
            asyncio.to_thread(claim_batch, store),
            asyncio.to_thread(claim_batch, other_store),
        )
        first_ids = {task["id"] for task in first}
        second_ids = {task["id"] for task in second}
        assert len(first_ids) == 10
        assert len(second_ids) == 10
        assert first_ids.isdisjoint(second_ids)
        assert len(first_ids | second_ids) == 20
    finally:
        other_store.close()
        store.close()


async def test_recover_stale_running_marks_interrupted_without_auto_resume(
    tmp_path: Path,
) -> None:
    store = make_store(tmp_path)
    clock = Clock(NOW)
    calls: list[str] = []

    async def runner(task: dict, token: object) -> str:
        calls.append(task["prompt"])
        return "ok"

    task_id = store.create_task(prompt="orphan", schedule=once_at(NOW), runner="echo", now=NOW)
    assert len(store.claim_due(NOW, limit=1)) == 1

    # Simulate a crash: leave the row running with an old lease timestamp.
    with store._transaction() as conn:
        conn.execute(
            "UPDATE tasks SET updated_at = ? WHERE id = ?",
            ((NOW - timedelta(hours=2)).isoformat(), task_id),
        )

    assert store.recover_stale_running(lease_seconds=300, now=clock()) == [task_id]
    task = store.get_task(task_id)
    assert task is not None
    assert task["state"] == "interrupted"

    engine = TaskEngine(store, {"echo": runner}, now_func=clock)
    assert await engine.run_once() == []
    assert calls == []

    with pytest.raises(ValueError, match="side effects"):
        store.resume_task(task_id, now=clock())
    assert store.resume_task(task_id, allow_side_effects=True, now=clock()) is True
    assert await engine.run_once() == [task_id]
    assert calls == ["orphan"]
    store.close()


async def test_continuous_worker_fills_freed_slot_before_other_task_finishes(
    tmp_path: Path,
) -> None:
    store = make_store(tmp_path)
    long_started = asyncio.Event()
    short_started = asyncio.Event()
    finish_long = asyncio.Event()
    finish_short = asyncio.Event()
    new_task_ran = asyncio.Event()

    async def runner(task: dict, token: object) -> str:
        if task["prompt"] == "long":
            long_started.set()
            await finish_long.wait()
        elif task["prompt"] == "short":
            short_started.set()
            await finish_short.wait()
        else:
            new_task_ran.set()
        return "ok"

    store.create_task(prompt="long", schedule=once_at(NOW), runner="echo", now=NOW)
    store.create_task(prompt="short", schedule=once_at(NOW), runner="echo", now=NOW)
    engine = TaskEngine(store, {"echo": runner}, max_concurrency=2, now_func=clock_single(NOW))
    await engine.start()
    try:
        await asyncio.wait_for(long_started.wait(), timeout=1)
        await asyncio.wait_for(short_started.wait(), timeout=1)
        new_id = store.create_task(prompt="new", schedule=once_at(NOW), runner="echo", now=NOW)
        finish_short.set()

        await asyncio.wait_for(new_task_ran.wait(), timeout=1)
        assert not finish_long.is_set()
        assert store.get_task(new_id)["state"] == "completed"
    finally:
        finish_long.set()
        finish_short.set()
        await engine.stop()
        store.close()


async def test_new_task_submission_wakes_idle_continuous_worker(tmp_path: Path) -> None:
    store = make_store(tmp_path)
    ran = asyncio.Event()

    async def runner(task: dict, token: object) -> str:
        ran.set()
        return "ok"

    engine = TaskEngine(store, {"echo": runner}, max_concurrency=1, now_func=clock_single(NOW))
    await engine.start()
    try:
        task_id = store.create_task(
            prompt="submitted after start", schedule=once_at(NOW), runner="echo", now=NOW
        )
        await asyncio.wait_for(ran.wait(), timeout=1)
        assert store.get_task(task_id)["state"] == "completed"
    finally:
        await engine.stop()
        store.close()


async def test_worker_failure_does_not_stop_other_slots(tmp_path: Path) -> None:
    store = make_store(tmp_path)
    failed_id = store.create_task(
        prompt="fails",
        schedule=once_at(NOW),
        runner="echo",
        max_attempts=1,
        priority=10,
        now=NOW,
    )
    completed = asyncio.Event()

    async def runner(task: dict, token: object) -> str:
        if task["prompt"] == "fails":
            raise RuntimeError("expected runner failure")
        completed.set()
        return "ok"

    next_id = store.create_task(prompt="still runs", schedule=once_at(NOW), runner="echo", now=NOW)
    engine = TaskEngine(store, {"echo": runner}, max_concurrency=1, now_func=clock_single(NOW))
    await engine.start()
    try:
        await asyncio.wait_for(completed.wait(), timeout=1)
        assert store.get_task(failed_id)["state"] == "failed"
        assert store.get_task(next_id)["state"] == "completed"
    finally:
        await engine.stop()
        store.close()


async def test_continuous_workers_enforce_global_concurrency_and_unique_claims(
    tmp_path: Path,
) -> None:
    store = make_store(tmp_path)
    for index in range(5):
        store.create_task(prompt=f"task-{index}", schedule=once_at(NOW), runner="echo", now=NOW)
    release = asyncio.Event()
    two_started = asyncio.Event()
    completed = asyncio.Event()
    active = 0
    max_active = 0
    calls: list[str] = []

    async def runner(task: dict, token: object) -> str:
        nonlocal active, max_active
        active += 1
        max_active = max(max_active, active)
        calls.append(task["id"])
        if active == 2:
            two_started.set()
        try:
            await release.wait()
            return "ok"
        finally:
            active -= 1
            if len(calls) == 5:
                completed.set()

    engine = TaskEngine(store, {"echo": runner}, max_concurrency=2, now_func=clock_single(NOW))
    await engine.start()
    try:
        await asyncio.wait_for(two_started.wait(), timeout=1)
        assert len(calls) == 2
        release.set()
        await asyncio.wait_for(completed.wait(), timeout=1)
        assert max_active == 2
        assert len(calls) == 5
        assert len(set(calls)) == 5
        assert all(store.get_task(task_id)["state"] == "completed" for task_id in calls)
    finally:
        release.set()
        await engine.stop()
        store.close()


async def test_continuous_workers_enforce_per_provider_concurrency(
    tmp_path: Path,
) -> None:
    store = make_store(tmp_path)
    for index, runner_name in enumerate(("a", "a", "b", "b")):
        store.create_task(
            prompt=f"{runner_name}-{index}",
            schedule=once_at(NOW),
            runner=runner_name,
            now=NOW,
        )
    release = asyncio.Event()
    both_providers_started = asyncio.Event()
    active = {"provider-a": 0, "provider-b": 0}
    maximum = {"provider-a": 0, "provider-b": 0}
    started_providers: set[str] = set()
    completed = 0
    all_completed = asyncio.Event()

    async def run_for(provider: str, task: dict, token: object) -> str:
        nonlocal completed
        active[provider] += 1
        maximum[provider] = max(maximum[provider], active[provider])
        started_providers.add(provider)
        if len(started_providers) == 2:
            both_providers_started.set()
        try:
            await release.wait()
            return "ok"
        finally:
            active[provider] -= 1
            completed += 1
            if completed == 4:
                all_completed.set()

    async def runner_a(task: dict, token: object) -> str:
        return await run_for("provider-a", task, token)

    async def runner_b(task: dict, token: object) -> str:
        return await run_for("provider-b", task, token)

    engine = TaskEngine(
        store,
        {"a": runner_a, "b": runner_b},
        max_concurrency=4,
        runner_providers={"a": "provider-a", "b": "provider-b"},
        provider_concurrency={"provider-a": 1, "provider-b": 1},
        now_func=clock_single(NOW),
    )
    await engine.start()
    try:
        await asyncio.wait_for(both_providers_started.wait(), timeout=1)
        assert maximum == {"provider-a": 1, "provider-b": 1}
        release.set()
        await asyncio.wait_for(all_completed.wait(), timeout=1)
        assert maximum == {"provider-a": 1, "provider-b": 1}
    finally:
        release.set()
        await engine.stop()
        store.close()


async def test_approval_and_queued_cancellation_wake_workers_safely(tmp_path: Path) -> None:
    store = make_store(tmp_path)
    calls: list[str] = []
    completed = asyncio.Event()

    async def runner(task: dict, token: object) -> str:
        calls.append(task["prompt"])
        completed.set()
        return "ok"

    approved_id = store.create_task(
        prompt="approved",
        schedule=once_at(NOW),
        runner="echo",
        requires_approval=True,
        now=NOW,
    )
    cancelled_id = store.create_task(
        prompt="cancelled before claim",
        schedule=once_at(NOW),
        runner="echo",
        now=NOW,
    )
    engine = TaskEngine(store, {"echo": runner}, max_concurrency=1, now_func=clock_single(NOW))
    await engine.start()
    try:
        assert store.cancel_task(cancelled_id, "user cancelled", now=NOW)
        assert store.approve_task(approved_id, now=NOW)
        await asyncio.wait_for(completed.wait(), timeout=1)
        assert calls == ["approved"]
        assert store.get_task(cancelled_id)["state"] == "cancelled"
        assert store.get_task(approved_id)["state"] == "completed"
    finally:
        await engine.stop()
        store.close()


async def test_running_task_cancellation_uses_existing_cancel_token(tmp_path: Path) -> None:
    store = make_store(tmp_path)
    started = asyncio.Event()
    observed_cancel = asyncio.Event()

    async def runner(task: dict, token: object) -> str:
        started.set()
        await token.wait()  # type: ignore[attr-defined]
        observed_cancel.set()
        return "cancelled"

    task_id = store.create_task(
        prompt="cancel while running", schedule=once_at(NOW), runner="echo", now=NOW
    )
    engine = TaskEngine(store, {"echo": runner}, max_concurrency=1, now_func=clock_single(NOW))
    await engine.start()
    try:
        await asyncio.wait_for(started.wait(), timeout=1)
        assert store.cancel_task(task_id, "user cancelled", now=NOW)
        await asyncio.wait_for(observed_cancel.wait(), timeout=1.5)
        assert store.get_task(task_id)["state"] == "cancelled"
    finally:
        await engine.stop()
        store.close()


async def test_future_task_runs_when_its_durable_due_time_arrives(tmp_path: Path) -> None:
    store = make_store(tmp_path)
    completed = asyncio.Event()

    async def runner(task: dict, token: object) -> str:
        completed.set()
        return "ok"

    engine = TaskEngine(store, {"echo": runner}, max_concurrency=1)
    await engine.start()
    try:
        due_at = datetime.now(UTC).replace(microsecond=0) + timedelta(seconds=2)
        task_id = store.create_task(
            prompt="run later",
            schedule=once_at(due_at),
            runner="echo",
        )
        await asyncio.wait_for(completed.wait(), timeout=4)
        assert store.get_task(task_id)["state"] == "completed"
    finally:
        await engine.stop()
        store.close()


async def test_continuous_worker_runs_recurring_task_again_at_next_due_time(
    tmp_path: Path,
) -> None:
    store = make_store(tmp_path)
    calls = 0
    second_run = asyncio.Event()

    async def runner(task: dict, token: object) -> str:
        nonlocal calls
        calls += 1
        if calls == 2:
            second_run.set()
        return "ok"

    anchor = datetime.now(UTC) - timedelta(seconds=1)
    task_id = store.create_task(
        prompt="recurring",
        schedule={
            "kind": "interval",
            "anchor": anchor.isoformat(),
            "interval_seconds": 1,
        },
        runner="echo",
    )
    engine = TaskEngine(store, {"echo": runner}, max_concurrency=1)
    await engine.start()
    try:
        await asyncio.wait_for(second_run.wait(), timeout=3)
        task = store.get_task(task_id)
        assert calls == 2
        assert task["state"] == "pending"
        assert task["attempt"] == 0
        assert task["next_run_at"] is not None
    finally:
        await engine.stop()
        store.close()


async def test_engine_shutdown_marks_active_work_interrupted_and_restart_is_explicit(
    tmp_path: Path,
) -> None:
    store = make_store(tmp_path)
    started = asyncio.Event()
    calls = 0

    async def runner(task: dict, token: object) -> str:
        nonlocal calls
        calls += 1
        if calls == 1:
            started.set()
            await asyncio.Event().wait()
        return "resumed"

    task_id = store.create_task(prompt="durable", schedule=once_at(NOW), runner="echo", now=NOW)
    engine = TaskEngine(store, {"echo": runner}, max_concurrency=1, now_func=clock_single(NOW))
    await engine.start()
    await asyncio.wait_for(started.wait(), timeout=1)
    await engine.stop()
    assert store.get_task(task_id)["state"] == "interrupted"
    assert calls == 1

    assert store.resume_task(task_id, allow_side_effects=True, now=NOW)
    await engine.start()
    try:
        for _ in range(100):
            if store.get_task(task_id)["state"] == "completed":
                break
            await asyncio.sleep(0.01)
        assert store.get_task(task_id)["state"] == "completed"
        assert calls == 2
    finally:
        await engine.stop()
        store.close()


async def test_priority_aging_prevents_old_due_work_from_starving(
    tmp_path: Path,
) -> None:
    store = make_store(tmp_path)
    calls: list[str] = []

    async def runner(task: dict, token: object) -> str:
        calls.append(task["prompt"])
        return "ok"

    old_due = store.create_task(
        prompt="old low priority",
        schedule=once_at(NOW),
        runner="echo",
        priority=0,
        now=NOW - timedelta(minutes=10),
    )
    new_high = store.create_task(
        prompt="new high priority",
        schedule=once_at(NOW),
        runner="echo",
        priority=5,
        now=NOW,
    )
    engine = TaskEngine(store, {"echo": runner}, max_concurrency=1, now_func=clock_single(NOW))

    assert await engine.run_once(limit=1) == [old_due]
    assert calls == ["old low priority"]
    assert await engine.run_once(limit=1) == [new_high]
    assert calls == ["old low priority", "new high priority"]
    store.close()


async def test_continuous_worker_retries_only_after_backoff_due_time(tmp_path: Path) -> None:
    store = make_store(tmp_path)
    clock = Clock(NOW)
    attempts: list[int] = []
    second_attempt = asyncio.Event()

    async def runner(task: dict, token: object) -> str:
        attempts.append(task["attempt"])
        if len(attempts) == 1:
            raise RuntimeError("retry once")
        second_attempt.set()
        return "ok"

    task_id = store.create_task(
        prompt="retry",
        schedule=once_at(NOW),
        runner="echo",
        max_attempts=2,
        now=NOW,
    )
    engine = TaskEngine(store, {"echo": runner}, max_concurrency=1, now_func=clock)
    await engine.start()
    try:
        for _ in range(100):
            task = store.get_task(task_id)
            if task["state"] == "pending" and task["attempt"] == 1:
                break
            await asyncio.sleep(0.01)
        assert attempts == [1]
        clock.advance(1)
        engine.wake()
        await asyncio.sleep(0.05)
        assert attempts == [1]
        clock.advance(1)
        engine.wake()
        await asyncio.wait_for(second_attempt.wait(), timeout=1)
        assert attempts == [1, 2]
        assert store.get_task(task_id)["state"] == "completed"
    finally:
        await engine.stop()
        store.close()


def test_compute_next_run_daily_and_weekly() -> None:
    daily = compute_next_run(
        {"kind": "daily", "at": "08:30", "timezone": "UTC"},
        datetime(2026, 1, 1, 12, 0, tzinfo=UTC),
    )
    assert daily == datetime(2026, 1, 2, 8, 30, tzinfo=UTC)

    weekly = compute_next_run(
        {"kind": "weekly", "at": "09:00", "weekday": 0, "timezone": "UTC"},
        datetime(2026, 1, 2, 12, 0, tzinfo=UTC),  # Friday
    )
    assert weekly == datetime(2026, 1, 5, 9, 0, tzinfo=UTC)  # Monday

    once = compute_next_run(
        {"kind": "once", "at": NOW.isoformat()},
        NOW + timedelta(seconds=1),
    )
    assert once is None


def test_interval_schedule_with_end_before_anchor_has_no_run() -> None:
    schedule = {
        "kind": "interval",
        "anchor": (NOW + timedelta(hours=2)).isoformat(),
        "interval_seconds": 60,
        "until": (NOW + timedelta(hours=1)).isoformat(),
    }

    assert compute_next_run(schedule, NOW, until=NOW + timedelta(hours=1)) is None
