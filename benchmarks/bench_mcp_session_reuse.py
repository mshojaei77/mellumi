"""Offline cold-versus-warm benchmark for local stdio MCP sessions.

Run with:
    uv run --locked --extra agent python benchmarks/bench_mcp_session_reuse.py
"""

from __future__ import annotations

import argparse
import asyncio
import json
import statistics
import sys
import time
from collections.abc import Mapping
from typing import Any

from reactmcp.core.config import StdioServerConfig
from reactmcp.mcp.manager import MCPManager, MCPServerSessionPool

SERVER_SOURCE = r"""
from mcp.server.mcpserver import MCPServer

server = MCPServer(name="local-benchmark", version="1.0.0")

@server.tool(name="echo", description="Return the provided text.")
def echo(text: str) -> str:
    return text

if __name__ == "__main__":
    server.run(transport="stdio")
"""


async def run_turn(
    config: Mapping[str, StdioServerConfig],
    *,
    pool: MCPServerSessionPool | None,
) -> float:
    manager = MCPManager(config, session_pool=pool)
    started = time.perf_counter()
    try:
        tools, failures = await manager.discover_all()
        if failures or not tools:
            raise RuntimeError("local MCP benchmark discovery failed")
        result = await manager.call_tool(tools[0], {"text": "benchmark"})
        if result.text != "benchmark":
            raise RuntimeError("local MCP benchmark tool returned an unexpected result")
        return (time.perf_counter() - started) * 1000
    finally:
        await manager.aclose()


async def benchmark(iterations: int) -> dict[str, Any]:
    config = {
        "local": StdioServerConfig(
            command=sys.executable,
            args=["-u", "-c", SERVER_SOURCE],
            timeout_seconds=15,
        )
    }

    fresh_samples = [await run_turn(config, pool=None) for _ in range(iterations)]

    pool = MCPServerSessionPool()
    try:
        pooled_samples = [await run_turn(config, pool=pool) for _ in range(iterations)]
        return {
            "workload": "local stdio MCP: connect, list one tool, call echo, release",
            "iterations": iterations,
            "fresh_session_ms": {
                "median": round(statistics.median(fresh_samples), 3),
                "samples": [round(value, 3) for value in fresh_samples],
            },
            "pooled_session_ms": {
                "cold": round(pooled_samples[0], 3),
                "warm_median": round(statistics.median(pooled_samples[1:]), 3),
                "warm_samples": [round(value, 3) for value in pooled_samples[1:]],
            },
            "pool_stats": pool.stats,
        }
    finally:
        await pool.aclose()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--iterations", type=int, default=6)
    args = parser.parse_args()
    if args.iterations < 2:
        parser.error("--iterations must be at least 2")
    print(json.dumps(asyncio.run(benchmark(args.iterations)), indent=2))


if __name__ == "__main__":
    main()
