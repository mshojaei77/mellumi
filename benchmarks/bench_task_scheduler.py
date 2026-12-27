"""Compare finite batch ticks with continuous TaskEngine worker slots.

Run with:
    uv run --locked --extra agent python benchmarks/bench_task_scheduler.py

The workload is local and deterministic: one long task, short tasks, and a
second wave submitted while the first wave is still active. Results describe
SQLite-backed scheduler overhead, not provider or model latency.
"""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import json
import math
import statistics
import tempfile
import time
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from reactmcp.personal.tasks import TaskEngine, TaskStore

Scheduler = Literal["batch", "continuous"]


def _percentile(values: list[float], percentile: float) -> float:
    ordered = sorted(values)
    if not ordered:
        return 0.0
    index = max(0, math.ceil(percentile * len(ordered)) - 1)
    return ordered[index]


async def _iteration(
    directory: Path,
    *,
    scheduler: Scheduler,
    concurrency: int,
    iteration: int,
) -> dict[str, Any]:
    store = TaskStore(directory / f"{scheduler}-{concurrency}-{iteration}.sqlite")
    engine: TaskEngine | None = None
    submitted_at: dict[str, float] = {}
    executions: Counter[str] = Counter()
    queue_latencies_ms: list[float] = []
    wake_latencies_ms: list[float] = []
    busy_seconds = 0.0
    active = 0
    maximum_active = 0
    runner_finished = 0
    all_runner_finished = asyncio.Event()
    initial_started = asyncio.Event()
    expected_count = concurrency * 2
    fixed_now = datetime.now(UTC).replace(microsecond=0)

    async def runner(task: dict[str, Any], _token: object) -> str:
        nonlocal active, maximum_active, busy_seconds, runner_finished
        task_id = str(task["id"])
        started = time.perf_counter()
        active += 1
        maximum_active = max(maximum_active, active)
        executions[task_id] += 1
        queue_latencies_ms.append((started - submitted_at[task_id]) * 1000)
        if str(task["prompt"]).startswith("initial-"):
            initial_started.set()
        else:
            wake_latencies_ms.append((started - submitted_at[task_id]) * 1000)
        try:
            await asyncio.sleep(float(task["payload"]["duration_ms"]) / 1000)
            return "ok"
        finally:
            busy_seconds += time.perf_counter() - started
            active -= 1
            runner_finished += 1
            if runner_finished == expected_count:
                all_runner_finished.set()

    engine = TaskEngine(
        store,
        {"benchmark": runner},
        max_concurrency=concurrency,
        poll_interval=1.0,
    )

    task_ids: list[str] = []
    all_tasks_completed = asyncio.Event()

    def observe_task_states() -> None:
        if len(task_ids) == expected_count and all(
            (task := store.get_task(task_id)) is not None and task["state"] == "completed"
            for task_id in task_ids
        ):
            all_tasks_completed.set()

    store.add_task_wake_listener(observe_task_states)

    def submit(prompt: str, duration_ms: int, *, priority: int = 0) -> str:
        submitted_at_placeholder = time.perf_counter()
        task_id = store.create_task(
            prompt=prompt,
            schedule={"kind": "once", "at": fixed_now.isoformat()},
            runner="benchmark",
            payload={"duration_ms": duration_ms},
            priority=priority,
            now=fixed_now,
        )
        submitted_at[task_id] = submitted_at_placeholder
        task_ids.append(task_id)
        return task_id

    for slot in range(concurrency):
        if slot == 0:
            submit(f"initial-long-{slot}", 120, priority=10)
        else:
            submit(f"initial-short-{slot}", 12, priority=5)

    async def submit_wave() -> None:
        await initial_started.wait()
        await asyncio.sleep(0.005)
        for slot in range(concurrency):
            submit(f"wave-{slot}", 12)

    started_at = time.perf_counter()
    submission_task = asyncio.create_task(submit_wave())
    try:
        if scheduler == "continuous":
            await engine.start()
            await asyncio.wait_for(all_runner_finished.wait(), timeout=10)
        else:
            while runner_finished < expected_count:
                before = runner_finished
                await engine.run_once(limit=concurrency)
                if runner_finished == before:
                    await asyncio.sleep(0.001)

        await submission_task
        await asyncio.wait_for(all_tasks_completed.wait(), timeout=1)
        elapsed = time.perf_counter() - started_at
        failed = sum(store.get_task(task_id)["state"] != "completed" for task_id in task_ids)
        duplicates = sum(max(0, count - 1) for count in executions.values())
        result = {
            "scheduler": scheduler,
            "concurrency": concurrency,
            "total_workload_ms": elapsed * 1000,
            "queue_latency_ms": queue_latencies_ms,
            "scheduler_wakeup_latency_ms": wake_latencies_ms,
            "worker_utilization": busy_seconds / (elapsed * concurrency),
            "throughput_tasks_per_second": len(executions) / elapsed,
            "maximum_concurrency": maximum_active,
            "failed_tasks": failed,
            "duplicate_executions": duplicates,
        }
        return result
    finally:
        if scheduler == "continuous" and engine is not None:
            await engine.stop()
        store.remove_task_wake_listener(observe_task_states)
        if not submission_task.done():
            submission_task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await submission_task
        store.close()


def _summarize(runs: list[dict[str, Any]]) -> dict[str, Any]:
    total_ms = [float(run["total_workload_ms"]) for run in runs]
    queue = [value for run in runs for value in run["queue_latency_ms"]]
    wake = [value for run in runs for value in run["scheduler_wakeup_latency_ms"]]
    utilization = [float(run["worker_utilization"]) for run in runs]
    throughput = [float(run["throughput_tasks_per_second"]) for run in runs]
    return {
        "iterations": len(runs),
        "total_workload_ms": {
            "median": round(statistics.median(total_ms), 3),
            "p95": round(_percentile(total_ms, 0.95), 3),
        },
        "task_queue_latency_ms": {
            "median": round(statistics.median(queue), 3),
            "p95": round(_percentile(queue, 0.95), 3),
        },
        "scheduler_wakeup_latency_ms": {
            "median": round(statistics.median(wake), 3),
            "p95": round(_percentile(wake, 0.95), 3),
        },
        "worker_utilization": {
            "median": round(statistics.median(utilization), 4),
        },
        "throughput_tasks_per_second": {
            "median": round(statistics.median(throughput), 3),
        },
        "maximum_concurrency_observed": max(int(run["maximum_concurrency"]) for run in runs),
        "failed_tasks_total": sum(int(run["failed_tasks"]) for run in runs),
        "duplicate_executions_total": sum(int(run["duplicate_executions"]) for run in runs),
    }


async def benchmark(iterations: int, warmups: int, concurrency_levels: list[int]) -> dict[str, Any]:
    results: dict[str, Any] = {}
    with tempfile.TemporaryDirectory(prefix="reactmcp-task-scheduler-") as raw_directory:
        directory = Path(raw_directory)
        for concurrency in concurrency_levels:
            pair: dict[str, list[dict[str, Any]]] = {"batch": [], "continuous": []}
            for scheduler in ("batch", "continuous"):
                for index in range(warmups):
                    await _iteration(
                        directory,
                        scheduler=scheduler,
                        concurrency=concurrency,
                        iteration=-(index + 1),
                    )
                for index in range(iterations):
                    pair[scheduler].append(
                        await _iteration(
                            directory,
                            scheduler=scheduler,
                            concurrency=concurrency,
                            iteration=index,
                        )
                    )
            results[str(concurrency)] = {
                scheduler: _summarize(runs) for scheduler, runs in pair.items()
            }
    return {
        "workload": (
            "one 120ms task, short tasks, then an equal-sized 12ms wave submitted "
            "5ms after the first runner starts"
        ),
        "warmup_runs_per_scheduler_and_concurrency": warmups,
        "concurrency_levels": concurrency_levels,
        "measurements": results,
        "notes": [
            "Batch mode repeatedly calls the compatible finite run_once() helper.",
            "Continuous mode uses the persistent worker pool and store wake notifications.",
            "Queue latency is measured per task from durable submission to runner start.",
            "Wake-up latency is the subset for tasks submitted in the second wave.",
            "p95 is nearest-rank over the stated sample set; no p99 is reported.",
            "This is a deterministic local benchmark, not provider/model performance.",
        ],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--iterations", type=int, default=20)
    parser.add_argument("--warmups", type=int, default=2)
    parser.add_argument("--concurrency", type=int, nargs="+", default=[1, 2, 4])
    args = parser.parse_args()
    if args.iterations < 1:
        parser.error("--iterations must be at least 1")
    if args.warmups < 0:
        parser.error("--warmups must be >= 0")
    if not args.concurrency or any(value < 1 for value in args.concurrency):
        parser.error("--concurrency values must be positive")
    print(
        json.dumps(
            asyncio.run(benchmark(args.iterations, args.warmups, args.concurrency)),
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
