"""Task-affine reusable MCP session pool tests."""

from __future__ import annotations

import asyncio
import sys
from typing import Any

import pytest

from reactmcp.core.config import StdioServerConfig
from reactmcp.core.errors import MCPConnectionError
from reactmcp.mcp.manager import MCPManager, MCPServerSessionPool
from reactmcp.mcp.models import ToolCallResult
from tests.helpers import make_tool


class FakeConnection:
    def __init__(
        self,
        *,
        call_error_once: bool = False,
        block_calls: bool = False,
        block_connect: bool = False,
        connect_gate: asyncio.Event | None = None,
    ) -> None:
        self.call_error_once = call_error_once
        self.block_calls = block_calls
        self.block_connect = block_connect
        self.connect_gate = connect_gate
        self.connect_calls = 0
        self.list_calls = 0
        self.call_calls = 0
        self.close_calls = 0
        self.connect_task: asyncio.Task[Any] | None = None
        self.close_task: asyncio.Task[Any] | None = None
        self.call_started = asyncio.Event()
        self.call_cancelled = False
        self.connect_started = asyncio.Event()
        self.connect_cancelled = False

    async def connect(self) -> None:
        self.connect_calls += 1
        self.connect_task = asyncio.current_task()
        self.connect_started.set()
        if self.block_connect:
            try:
                await (self.connect_gate or asyncio.Event()).wait()
            except asyncio.CancelledError:
                self.connect_cancelled = True
                raise

    async def list_tools(self) -> list[Any]:
        self.list_calls += 1
        return [make_tool(server="srv", name="echo")]

    async def call_tool(self, tool_name: str, arguments: dict[str, Any]) -> ToolCallResult:
        self.call_calls += 1
        self.call_started.set()
        if self.call_error_once:
            self.call_error_once = False
            raise MCPConnectionError("temporary connection failure")
        if self.block_calls and arguments.get("block") is True:
            try:
                await asyncio.Event().wait()
            except asyncio.CancelledError:
                self.call_cancelled = True
                raise
        return ToolCallResult(server="srv", tool=tool_name, text=str(arguments))

    async def aclose(self) -> None:
        self.close_calls += 1
        self.close_task = asyncio.current_task()


def _config(**overrides: Any) -> StdioServerConfig:
    return StdioServerConfig(
        command=sys.executable,
        args=["-c", "pass"],
        **overrides,
    )


class TestMCPServerSessionPool:
    async def test_reuses_session_but_refreshes_tool_listing(self) -> None:
        made: list[FakeConnection] = []

        def factory(name: str, config: Any) -> FakeConnection:
            del name, config
            connection = FakeConnection()
            made.append(connection)
            return connection

        pool = MCPServerSessionPool(connection_factory=factory)
        first = await pool.acquire("srv", _config())
        await first.connect()
        assert [tool.id for tool in await first.list_tools()] == ["srv.echo"]
        await first.aclose()

        second = await pool.acquire("srv", _config())
        await second.connect()
        assert second.session_reused is True
        assert [tool.id for tool in await second.list_tools()] == ["srv.echo"]
        await second.aclose()

        assert len(made) == 1
        assert made[0].connect_calls == 1
        assert made[0].list_calls == 2
        await pool.aclose()
        assert made[0].close_calls == 1
        assert made[0].connect_task is made[0].close_task

    async def test_config_and_credential_changes_replace_session(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        made: list[FakeConnection] = []

        def factory(name: str, config: Any) -> FakeConnection:
            del name, config
            connection = FakeConnection(call_error_once=not made)
            made.append(connection)
            return connection

        pool = MCPServerSessionPool(connection_factory=factory)
        monkeypatch.setenv("MCP_TEST_TOKEN", "first")
        config = _config(required_env=["MCP_TEST_TOKEN"])
        first = await pool.acquire("srv", config)
        await first.connect()
        await first.aclose()

        trusted = config.model_copy(update={"trusted": True})
        second = await pool.acquire("srv", trusted)
        await second.connect()
        await second.aclose()

        monkeypatch.setenv("MCP_TEST_TOKEN", "rotated")
        third = await pool.acquire("srv", trusted)
        await third.connect()
        await third.aclose()

        assert len(made) == 3
        assert made[0].close_calls == 1
        assert made[1].close_calls == 1
        await pool.aclose()
        assert made[2].close_calls == 1

    def test_pool_can_be_reused_after_event_loop_restart(self) -> None:
        made: list[FakeConnection] = []

        def factory(name: str, config: Any) -> FakeConnection:
            del name, config
            connection = FakeConnection()
            made.append(connection)
            return connection

        pool = MCPServerSessionPool(connection_factory=factory)

        async def use_once() -> None:
            lease = await pool.acquire("srv", _config())
            await lease.connect()
            await lease.aclose()

        asyncio.run(use_once())
        asyncio.run(use_once())
        asyncio.run(pool.aclose())

        assert len(made) == 2
        assert [connection.connect_calls for connection in made] == [1, 1]
        assert [connection.close_calls for connection in made] == [1, 1]

    async def test_idle_session_expires_before_reuse(self) -> None:
        now = [100.0]
        made: list[FakeConnection] = []

        def factory(name: str, config: Any) -> FakeConnection:
            del name, config
            connection = FakeConnection()
            made.append(connection)
            return connection

        pool = MCPServerSessionPool(
            connection_factory=factory,
            idle_ttl_seconds=10,
            clock=lambda: now[0],
        )
        first = await pool.acquire("srv", _config())
        await first.connect()
        await first.aclose()

        now[0] = 111.0
        second = await pool.acquire("srv", _config())
        await second.connect()
        await second.aclose()

        assert len(made) == 2
        assert made[0].close_calls == 1
        await pool.aclose()

    async def test_shutdown_waits_for_lease_reacquired_after_idle_release(self) -> None:
        made: list[FakeConnection] = []

        def factory(name: str, config: Any) -> FakeConnection:
            del name, config
            connection = FakeConnection()
            made.append(connection)
            return connection

        pool = MCPServerSessionPool(connection_factory=factory)
        first = await pool.acquire("srv", _config())
        await first.connect()
        await first.aclose()

        second = await pool.acquire("srv", _config())
        await second.connect()
        shutdown = asyncio.create_task(pool.aclose())
        await asyncio.sleep(0)

        assert not shutdown.done()
        assert made[0].close_calls == 0
        await second.aclose()
        await shutdown
        assert made[0].close_calls == 1

    async def test_connection_failure_reconnects_without_internal_retry(self) -> None:
        made: list[FakeConnection] = []

        def factory(name: str, config: Any) -> FakeConnection:
            del name, config
            connection = FakeConnection(call_error_once=not made)
            made.append(connection)
            return connection

        pool = MCPServerSessionPool(connection_factory=factory)
        lease = await pool.acquire("srv", _config())
        await lease.connect()

        with pytest.raises(MCPConnectionError, match="temporary"):
            await lease.call_tool("echo", {})
        assert made[0].call_calls == 1
        assert made[0].close_calls == 1

        result = await lease.call_tool("echo", {"text": "retry"})
        assert result.text == "{'text': 'retry'}"
        assert len(made) == 2
        assert made[1].connect_calls == 1

        await lease.aclose()
        await pool.aclose()

    async def test_cancelled_call_does_not_cancel_another_execution(self) -> None:
        made: list[FakeConnection] = []

        def factory(name: str, config: Any) -> FakeConnection:
            del name, config
            connection = FakeConnection(block_calls=True)
            made.append(connection)
            return connection

        pool = MCPServerSessionPool(connection_factory=factory)
        lease = await pool.acquire("srv", _config())
        await lease.connect()
        task = asyncio.create_task(lease.call_tool("echo", {"block": True}))
        await made[0].call_started.wait()
        other = await lease.call_tool("echo", {"text": "still-running"})
        assert other.text == "{'text': 'still-running'}"

        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task

        reconnected = await lease.call_tool("echo", {"text": "after-cancel"})
        assert reconnected.text == "{'text': 'after-cancel'}"
        await lease.aclose()
        await pool.aclose()
        assert made[0].call_cancelled is True
        assert made[0].close_calls == 1
        assert len(made) == 2

    async def test_cancelled_unshared_connect_closes_transport_promptly(self) -> None:
        made: list[FakeConnection] = []
        factory_started = asyncio.Event()

        def factory(name: str, config: Any) -> FakeConnection:
            del name, config
            connection = FakeConnection(block_connect=True)
            made.append(connection)
            factory_started.set()
            return connection

        pool = MCPServerSessionPool(connection_factory=factory)
        lease = await pool.acquire("srv", _config())
        connecting = asyncio.create_task(lease.connect())
        await factory_started.wait()
        await made[0].connect_started.wait()
        connecting.cancel()
        with pytest.raises(asyncio.CancelledError):
            await connecting

        await lease.aclose()
        await pool.aclose()
        assert made[0].connect_cancelled is True
        assert made[0].close_calls == 1

    async def test_cancelled_connect_keeps_startup_for_another_lease(self) -> None:
        made: list[FakeConnection] = []
        connect_gate = asyncio.Event()
        factory_started = asyncio.Event()

        def factory(name: str, config: Any) -> FakeConnection:
            del name, config
            connection = FakeConnection(block_connect=True, connect_gate=connect_gate)
            made.append(connection)
            factory_started.set()
            return connection

        pool = MCPServerSessionPool(connection_factory=factory)
        first = await pool.acquire("srv", _config())
        second = await pool.acquire("srv", _config())
        connecting = asyncio.create_task(first.connect())
        await factory_started.wait()
        await made[0].connect_started.wait()
        connecting.cancel()
        with pytest.raises(asyncio.CancelledError):
            await connecting

        connect_gate.set()
        await second.connect()
        assert second.session_reused is True
        assert made[0].connect_cancelled is False
        await first.aclose()
        await second.aclose()
        await pool.aclose()

    async def test_manager_releases_shared_sessions_without_sharing_execution_state(self) -> None:
        made: list[FakeConnection] = []

        def factory(name: str, config: Any) -> FakeConnection:
            del name, config
            connection = FakeConnection(call_error_once=not made)
            made.append(connection)
            return connection

        pool = MCPServerSessionPool(connection_factory=factory)
        first_charges: list[str] = []
        second_charges: list[str] = []
        config = _config()
        first = MCPManager(
            {"srv": config},
            session_pool=pool,
            reserve_retry=lambda spec: first_charges.append(spec.id),
        )
        second = MCPManager(
            {"srv": config},
            session_pool=pool,
            reserve_retry=lambda spec: second_charges.append(spec.id),
        )

        first_tools, first_failures = await first.discover_all()
        second_tools, second_failures = await second.discover_all()
        assert first_failures == second_failures == []
        assert [tool.id for tool in first_tools] == [tool.id for tool in second_tools]

        first_result = await first.call_tool(first_tools[0], {}, retry_safe=True)
        second_result = await second.call_tool(second_tools[0], {}, retry_safe=False)
        assert first_result.text == "{}"
        assert second_result.text == "{}"
        assert first_charges == ["srv.echo"]
        assert second_charges == []

        await first.aclose()
        await second.aclose()
        assert made[0].connect_calls == 1
        assert made[0].list_calls == 2
        assert len(made) == 2
        assert made[1].list_calls == 0
        await pool.aclose()
