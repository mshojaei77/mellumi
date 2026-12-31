"""MCP server connections and lifecycle management.

Connections are opened and closed in the same asyncio task. MCP transports use
AnyIO task groups internally, which are task-affine; do not hand a live
connection to another task for closing.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import os
import time
from collections.abc import Callable, Mapping
from contextlib import AsyncExitStack, suppress
from dataclasses import dataclass, field
from typing import Any, cast

from pydantic import BaseModel, ConfigDict

from reactmcp.core.config import HttpServerConfig, ServerConfig, StdioServerConfig
from reactmcp.core.errors import (
    ConfigurationError,
    MCPConnectionError,
    MCPDiscoveryError,
    MCPError,
    MCPProtocolError,
    MCPToolError,
    ReActMCPError,
)
from reactmcp.core.events import EventKind, EventStatus
from reactmcp.core.security import redact_text, sanitize_text
from reactmcp.mcp.models import ToolAnnotationsInfo, ToolCallResult, ToolSpec, make_model_tool_name
from reactmcp.observability.tracer import Tracer


class ServerFailure(BaseModel):
    model_config = ConfigDict(extra="forbid")

    server: str
    code: str
    message: str


def _safe_message(exc: BaseException) -> str:
    text, _ = sanitize_text(redact_text(f"{type(exc).__name__}: {exc}"), max_chars=400)
    return text


def _extract_result(result: Any) -> tuple[str, Any]:
    content = getattr(result, "content", None)
    parts: list[str] = []
    if isinstance(content, list):
        for item in content:
            kind = getattr(item, "type", None)
            if kind == "text":
                parts.append(str(getattr(item, "text", "")))
            elif kind == "resource":
                resource = getattr(item, "resource", None)
                resource_text = getattr(resource, "text", None)
                parts.append(
                    resource_text
                    if isinstance(resource_text, str)
                    else "[embedded resource omitted]"
                )
            elif kind in {"image", "audio"}:
                parts.append(f"[{kind} content omitted]")
            else:
                parts.append(f"[{kind or 'unknown'} content omitted]")
    structured = getattr(result, "structured_content", None)
    text = "\n".join(part for part in parts if part)
    if not text and structured is not None:
        text = json.dumps(structured, ensure_ascii=False, indent=2, default=str)
    return text, structured


class MCPServerConnection:
    """One live MCP session (stdio or Streamable HTTP)."""

    def __init__(self, name: str, config: ServerConfig) -> None:
        self.name = name
        self.config = config
        self._stack: AsyncExitStack | None = None
        self._session: Any = None
        self._connected = False

    @property
    def connected(self) -> bool:
        return self._connected

    async def connect(self) -> None:
        if self._connected:
            return
        stack = AsyncExitStack()
        try:
            await stack.__aenter__()
            self._stack = stack
            read_stream, write_stream = await self._open_transport(stack)
            from mcp import ClientSession

            session = await stack.enter_async_context(ClientSession(read_stream, write_stream))
            await asyncio.wait_for(session.initialize(), timeout=self.config.timeout_seconds)
            self._session = session
            self._connected = True
        except ReActMCPError:
            await self._close_stack()
            raise
        except Exception as exc:
            await self._close_stack()
            raise MCPConnectionError(
                f"Failed to connect to MCP server {self.name!r}",
                server=self.name,
                transport=self.config.transport,
                error_type=type(exc).__name__,
                detail=redact_text(str(exc))[:300],
            ) from exc

    async def _open_transport(self, stack: AsyncExitStack) -> tuple[Any, Any]:
        config = self.config
        if isinstance(config, StdioServerConfig):
            from mcp.client.stdio import StdioServerParameters, stdio_client

            params = StdioServerParameters(
                command=config.command,
                args=list(config.args),
                env=dict(config.env) if config.env else None,
                cwd=config.cwd,
                encoding=config.encoding,
                encoding_error_handler=config.encoding_error_handler,
            )
            streams = await stack.enter_async_context(stdio_client(params))
            return streams[0], streams[1]
        if isinstance(config, HttpServerConfig):
            import httpx2
            from mcp.client.streamable_http import streamable_http_client

            headers = dict(config.headers)
            for header, env_name in config.headers_env.items():
                value = os.environ.get(env_name)
                if not value:
                    raise ConfigurationError(
                        f"Missing environment variable {env_name!r} for header "
                        f"{header!r} of server {self.name!r}",
                        env_var=env_name,
                        server=self.name,
                    )
                headers[header] = value
            http_client = httpx2.AsyncClient(
                headers=headers,
                verify=config.verify_tls,
                timeout=httpx2.Timeout(config.timeout_seconds, read=None),
                follow_redirects=False,
            )
            await stack.enter_async_context(http_client)
            streams = await stack.enter_async_context(
                streamable_http_client(config.url, http_client=http_client)
            )
            return streams[0], streams[1]
        raise ConfigurationError(
            f"Unsupported transport for server {self.name!r}"
        )  # pragma: no cover

    async def _close_stack(self) -> None:
        stack, self._stack = self._stack, None
        self._session = None
        self._connected = False
        if stack is not None:
            try:
                await stack.aclose()
            except BaseException as exc:  # pragma: no cover - best-effort teardown
                # AnyIO raises BaseExceptionGroup on teardown failures; never hide
                # the original error.
                if isinstance(exc, asyncio.CancelledError):
                    raise
        return None

    async def aclose(self) -> None:
        await self._close_stack()

    async def __aenter__(self) -> MCPServerConnection:
        await self.connect()
        return self

    async def __aexit__(self, *exc_info: object) -> None:
        await self.aclose()

    def _require_session(self) -> Any:
        if not self._connected or self._session is None:
            raise MCPConnectionError(f"MCP server {self.name!r} is not connected", server=self.name)
        return self._session

    async def list_tools(self) -> list[ToolSpec]:
        session = self._require_session()
        from mcp import types as mcp_types

        tools: list[ToolSpec] = []
        cursor: str | None = None
        seen_cursors: set[str] = set()
        params_cls = getattr(mcp_types, "PaginatedRequestParams", None)
        for _ in range(100):
            try:
                if cursor is None or params_cls is None:
                    result = await asyncio.wait_for(
                        session.list_tools(), timeout=self.config.timeout_seconds
                    )
                else:
                    result = await asyncio.wait_for(
                        session.list_tools(params=params_cls(cursor=cursor)),
                        timeout=self.config.timeout_seconds,
                    )
            except Exception as exc:
                raise MCPDiscoveryError(
                    f"Failed to list tools from MCP server {self.name!r}",
                    server=self.name,
                    error_type=type(exc).__name__,
                ) from exc
            for tool in getattr(result, "tools", []) or []:
                raw_schema = getattr(tool, "input_schema", None)
                schema = (
                    dict(raw_schema)
                    if isinstance(raw_schema, dict)
                    else {"type": "object", "properties": {}}
                )
                annotations = getattr(tool, "annotations", None)
                info = ToolAnnotationsInfo(
                    title=getattr(annotations, "title", None) if annotations is not None else None,
                    read_only=bool(getattr(annotations, "read_only_hint", False))
                    if annotations is not None
                    else False,
                    destructive=bool(getattr(annotations, "destructive_hint", False))
                    if annotations is not None
                    else False,
                    idempotent=bool(getattr(annotations, "idempotent_hint", False))
                    if annotations is not None
                    else False,
                    open_world=bool(getattr(annotations, "open_world_hint", False))
                    if annotations is not None
                    else False,
                )
                name = str(getattr(tool, "name", ""))
                if not name:
                    continue
                tools.append(
                    ToolSpec(
                        server=self.name,
                        name=name,
                        model_name=make_model_tool_name(self.name, name),
                        description=str(getattr(tool, "description", "") or ""),
                        input_schema=schema,
                        annotations=info,
                    )
                )
            next_cursor = getattr(result, "next_cursor", None)
            if not next_cursor or next_cursor in seen_cursors:
                break
            seen_cursors.add(next_cursor)
            cursor = str(next_cursor)
        return tools

    async def call_tool(self, tool_name: str, arguments: dict[str, Any]) -> ToolCallResult:
        session = self._require_session()
        from mcp.types import CallToolResult

        try:
            result = await asyncio.wait_for(
                session.call_tool(tool_name, arguments),
                timeout=self.config.timeout_seconds,
            )
        except TimeoutError as exc:
            raise MCPToolError(
                f"Tool call timed out after {self.config.timeout_seconds}s",
                server=self.name,
                tool=tool_name,
            ) from exc
        except Exception as exc:
            raise MCPConnectionError(
                f"Tool call to MCP server {self.name!r} failed",
                server=self.name,
                tool=tool_name,
                error_type=type(exc).__name__,
            ) from exc
        if not isinstance(result, CallToolResult):
            raise MCPProtocolError(
                "MCP server returned an unexpected tool result type",
                server=self.name,
                tool=tool_name,
            )
        text, structured = _extract_result(result)
        if result.is_error:
            raise MCPToolError(
                text or "MCP tool returned an error",
                server=self.name,
                tool=tool_name,
            )
        return ToolCallResult(
            server=self.name,
            tool=tool_name,
            text=text,
            structured_content=structured,
            is_error=False,
        )


@dataclass(slots=True)
class _SessionRequest:
    operation: str
    arguments: tuple[Any, ...]
    future: asyncio.Future[Any]
    cancelled: bool = False
    task: asyncio.Task[Any] | None = None
    cancel_owner_if_unshared: Callable[[], bool] | None = None


class _MCPServerSessionActor:
    """Own one live MCP connection in a dedicated asyncio task."""

    def __init__(
        self,
        name: str,
        config: ServerConfig,
        connection_factory: Callable[[str, ServerConfig], Any],
    ) -> None:
        self.name = name
        self.config = config
        self._connection_factory = connection_factory
        self._queue: asyncio.Queue[_SessionRequest] = asyncio.Queue()
        self._task: asyncio.Task[None] | None = None
        self._close_task: asyncio.Task[None] | None = None
        self._connection: Any = None
        self._closed = False

    @property
    def stopped(self) -> bool:
        return self._task is not None and self._task.done()

    @property
    def unavailable(self) -> bool:
        return self._closed or self.stopped

    def start(self) -> None:
        if self._task is None:
            self._task = asyncio.create_task(
                self._serve(), name=f"reactmcp-mcp-session:{self.name}"
            )

    async def request(
        self,
        operation: str,
        *arguments: Any,
        cancel_owner_if_unshared: Callable[[], bool] | None = None,
    ) -> Any:
        if self._closed:
            raise MCPConnectionError(
                f"MCP session for server {self.name!r} is closed", server=self.name
            )
        if self.stopped:
            self._task = None
        self.start()
        future = asyncio.get_running_loop().create_future()
        request = _SessionRequest(
            operation=operation,
            arguments=arguments,
            future=future,
            cancel_owner_if_unshared=cancel_owner_if_unshared,
        )
        await self._queue.put(request)
        try:
            return await asyncio.shield(future)
        except asyncio.CancelledError:
            request.cancelled = True
            future.cancel()
            task = request.task
            if task is not None and not task.done():
                if task is self._task:
                    should_cancel_owner = (
                        request.cancel_owner_if_unshared is None
                        or request.cancel_owner_if_unshared()
                    )
                    if should_cancel_owner:
                        self._closed = True
                        task.cancel()
                        await asyncio.gather(task, return_exceptions=True)
                else:
                    task.cancel()
            raise

    async def _ensure_connection(self) -> bool:
        """Return True when this request created a new transport session."""
        if self._connection is not None:
            return False
        connection = self._connection_factory(self.name, self.config)
        self._connection = connection
        try:
            await connection.connect()
        except BaseException:
            await self._drop_connection()
            raise
        return True

    async def _drop_connection(self) -> None:
        connection, self._connection = self._connection, None
        if connection is not None:
            await connection.aclose()

    async def _serve(self) -> None:
        in_flight: dict[asyncio.Task[Any], _SessionRequest] = {}
        pending: _SessionRequest | None = None
        queue_get = asyncio.create_task(self._queue.get())
        invalidate_connection = False
        try:
            while True:
                if invalidate_connection and not in_flight:
                    with suppress(BaseException):
                        await self._drop_connection()
                    invalidate_connection = False

                if pending is not None:
                    request = pending
                    if invalidate_connection:
                        pass
                    elif request.cancelled or request.future.cancelled():
                        pending = None
                    elif request.operation == "connect":
                        pending = None
                        request.task = asyncio.current_task()
                        try:
                            connected = await self._ensure_connection()
                            if request.cancelled:
                                continue
                            if not request.future.done():
                                request.future.set_result(connected)
                        except BaseException as exc:
                            if not request.future.done():
                                request.future.set_exception(exc)
                            if isinstance(exc, asyncio.CancelledError):
                                raise
                        finally:
                            request.task = None
                    else:
                        pending = None
                        try:
                            await self._ensure_connection()
                        except BaseException as exc:
                            if not request.future.done():
                                request.future.set_exception(exc)
                            if isinstance(exc, asyncio.CancelledError):
                                raise
                            continue
                        if request.cancelled or request.future.cancelled():
                            continue
                        connection = self._connection
                        if connection is None:  # pragma: no cover - guarded by ensure
                            if not request.future.done():
                                request.future.set_exception(
                                    MCPConnectionError(
                                        f"MCP server {self.name!r} is not connected",
                                        server=self.name,
                                    )
                                )
                            continue
                        task = asyncio.create_task(
                            self._perform(connection, request),
                            name=f"reactmcp-mcp-request:{self.name}:{request.operation}",
                        )
                        request.task = task
                        in_flight[task] = request

                waiters: set[asyncio.Task[Any]] = set(in_flight)
                if pending is None:
                    waiters.add(queue_get)
                if not waiters:
                    raise RuntimeError("MCP session actor has no active work")
                done, _ = await asyncio.wait(
                    waiters,
                    return_when=asyncio.FIRST_COMPLETED,
                )
                if pending is None and queue_get in done:
                    pending = queue_get.result()
                    queue_get = asyncio.create_task(self._queue.get())

                for task in done:
                    if task not in in_flight:
                        continue
                    request = in_flight.pop(task)
                    try:
                        result = task.result()
                    except BaseException as exc:
                        if not request.future.done():
                            request.future.set_exception(exc)
                        if isinstance(
                            exc,
                            (
                                asyncio.CancelledError,
                                MCPConnectionError,
                                MCPDiscoveryError,
                                MCPProtocolError,
                            ),
                        ):
                            invalidate_connection = True
                    else:
                        if not request.future.done():
                            request.future.set_result(result)

        finally:
            queue_get.cancel()
            await asyncio.gather(queue_get, return_exceptions=True)
            for task in in_flight:
                if not task.done():
                    task.cancel()
            if in_flight:
                await asyncio.gather(*in_flight, return_exceptions=True)
                for request in in_flight.values():
                    if not request.future.done():
                        request.future.set_exception(
                            MCPConnectionError(
                                f"MCP session for server {self.name!r} stopped",
                                server=self.name,
                            )
                        )
            with suppress(BaseException):
                await self._drop_connection()
            if pending is not None and not pending.future.done():
                pending.future.set_exception(
                    MCPConnectionError(
                        f"MCP session for server {self.name!r} stopped",
                        server=self.name,
                    )
                )
            while not self._queue.empty():
                queued = self._queue.get_nowait()
                if not queued.future.done():
                    queued.future.set_exception(
                        MCPConnectionError(
                            f"MCP session for server {self.name!r} is closed",
                            server=self.name,
                        )
                    )

    async def _perform(self, connection: Any, request: _SessionRequest) -> Any:
        method = getattr(connection, request.operation)
        return await method(*request.arguments)

    async def _join_actor(self, task: asyncio.Task[None]) -> None:
        await asyncio.gather(task, return_exceptions=True)

    async def aclose(self) -> None:
        if self._close_task is None:
            self._closed = True
            task = self._task
            if task is None:
                return
            if not task.done():
                task.cancel()
            self._close_task = asyncio.create_task(self._join_actor(task))
        await asyncio.shield(self._close_task)


@dataclass(slots=True, eq=False)
class _SessionPoolEntry:
    name: str
    fingerprint: str
    actor: _MCPServerSessionActor
    references: int
    last_used: float
    retired: bool = False
    released: asyncio.Event = field(default_factory=asyncio.Event)


class MCPServerSessionLease:
    """Per-execution handle; releasing it never closes a shared live session."""

    def __init__(self, pool: MCPServerSessionPool, entry: _SessionPoolEntry) -> None:
        self._pool = pool
        self._entry = entry
        self._released = False
        self.session_reused = False

    async def connect(self) -> None:
        connected = await self._entry.actor.request(
            "connect",
            cancel_owner_if_unshared=lambda: self._entry.references <= 1,
        )
        self.session_reused = not connected

    async def list_tools(self) -> list[ToolSpec]:
        return cast(list[ToolSpec], await self._entry.actor.request("list_tools"))

    async def call_tool(self, tool_name: str, arguments: dict[str, Any]) -> ToolCallResult:
        return cast(
            ToolCallResult,
            await self._entry.actor.request("call_tool", tool_name, arguments),
        )

    async def aclose(self) -> None:
        if self._released:
            return
        self._released = True
        await self._pool._release(self._entry)


class MCPServerSessionPool:
    """Application-scoped, config-aware pool for task-affine MCP sessions."""

    def __init__(
        self,
        *,
        idle_ttl_seconds: float = 900.0,
        clock: Callable[[], float] = time.monotonic,
        connection_factory: Callable[[str, ServerConfig], Any] = MCPServerConnection,
    ) -> None:
        if idle_ttl_seconds <= 0:
            raise ValueError("MCP session idle TTL must be positive")
        self._idle_ttl_seconds = idle_ttl_seconds
        self._clock = clock
        self._connection_factory = connection_factory
        self._fingerprint_key = os.urandom(32)
        self._entries: dict[str, _SessionPoolEntry] = {}
        self._retired: set[_SessionPoolEntry] = set()
        self._lock = asyncio.Lock()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._closed = False
        self._stats = {
            "created": 0,
            "reused": 0,
            "invalidated": 0,
            "expired": 0,
        }

    @property
    def stats(self) -> dict[str, int]:
        return {**self._stats, "active_sessions": len(self._entries)}

    def _fingerprint(self, name: str, config: ServerConfig) -> str:
        env_names = set(config.required_env)
        headers_env = getattr(config, "headers_env", {})
        env_names.update(headers_env.values())
        environment = (
            dict(sorted(os.environ.items()))
            if isinstance(config, StdioServerConfig)
            else {key: os.environ.get(key) for key in sorted(env_names)}
        )
        payload = {
            "server": name,
            "config": config.model_dump(mode="json"),
            "environment": environment,
        }
        encoded = json.dumps(
            payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False
        ).encode("utf-8")
        return hmac.new(self._fingerprint_key, encoded, hashlib.sha256).hexdigest()

    def _bind_loop(self) -> None:
        loop = asyncio.get_running_loop()
        if self._loop is None or self._loop is loop:
            self._loop = loop
            return
        entries = list(self._entries.values()) + list(self._retired)
        if any(entry.references or not entry.actor.stopped for entry in entries):
            raise RuntimeError("MCP session pool cannot span active asyncio event loops")
        # asyncio.run() cancels and drains its tasks before closing the old loop;
        # those actors have already run their same-task transport cleanup.
        self._entries.clear()
        self._retired.clear()
        self._lock = asyncio.Lock()
        self._loop = loop

    async def acquire(self, name: str, config: ServerConfig) -> MCPServerSessionLease:
        self._bind_loop()
        stale: _SessionPoolEntry | None = None
        async with self._lock:
            if self._closed:
                raise MCPConnectionError("MCP session pool is closed", server=name)
            now = self._clock()
            fingerprint = self._fingerprint(name, config)
            entry = self._entries.get(name)
            if entry is not None:
                if entry.fingerprint != fingerprint:
                    stale = entry
                    self._stats["invalidated"] += 1
                elif now - entry.last_used >= self._idle_ttl_seconds or entry.actor.unavailable:
                    stale = entry
                    self._stats["expired"] += 1
                else:
                    if entry.references == 0:
                        entry.released.clear()
                    entry.references += 1
                    entry.last_used = now
                    self._stats["reused"] += 1
                    return MCPServerSessionLease(self, entry)
                self._entries.pop(name, None)
                stale.retired = True
                self._retired.add(stale)
            actor = _MCPServerSessionActor(name, config, self._connection_factory)
            actor.start()
            entry = _SessionPoolEntry(
                name=name,
                fingerprint=fingerprint,
                actor=actor,
                references=1,
                last_used=now,
            )
            self._entries[name] = entry
            self._stats["created"] += 1
        if stale is not None and stale.references == 0:
            await stale.actor.aclose()
            self._retired.discard(stale)
        return MCPServerSessionLease(self, entry)

    async def _release(self, entry: _SessionPoolEntry) -> None:
        close_actor = False
        async with self._lock:
            if entry.references <= 0:
                return
            entry.references -= 1
            entry.last_used = self._clock()
            if entry.references == 0:
                entry.released.set()
                if entry.retired or self._closed:
                    self._retired.discard(entry)
                    close_actor = True
        if close_actor:
            await entry.actor.aclose()

    async def aclose(self) -> None:
        self._bind_loop()
        async with self._lock:
            if self._closed:
                entries = list(self._retired)
            else:
                self._closed = True
                entries = list(self._entries.values()) + list(self._retired)
                self._entries.clear()
                for entry in entries:
                    entry.retired = True
                    self._retired.add(entry)
        await asyncio.gather(*(entry.released.wait() for entry in entries if entry.references > 0))
        await asyncio.gather(*(entry.actor.aclose() for entry in entries))
        async with self._lock:
            for entry in entries:
                self._retired.discard(entry)


class MCPManager:
    """Connects configured servers, discovers tools and routes tool calls."""

    def __init__(
        self,
        servers: Mapping[str, ServerConfig],
        *,
        tracer: Tracer | None = None,
        session_pool: MCPServerSessionPool | None = None,
        retry_mutating_tools: bool = False,
        reserve_retry: Callable[[ToolSpec], object] | None = None,
    ) -> None:
        if retry_mutating_tools:
            raise ConfigurationError(
                "MCPManager cannot retry potentially mutating tools. "
                "Use the approval-gated ToolInvoker recovery path."
            )
        self._reserve_retry = reserve_retry
        self._configs = dict(servers)
        self._tracer = tracer
        self._session_pool = session_pool
        self._connections: dict[str, MCPServerConnection | MCPServerSessionLease] = {}
        self._failures: list[ServerFailure] = []

    @property
    def failures(self) -> list[ServerFailure]:
        return list(self._failures)

    @property
    def connected_servers(self) -> list[str]:
        return sorted(self._connections)

    def _emit(
        self,
        kind: EventKind,
        *,
        status: EventStatus | None = None,
        latency_ms: float | None = None,
        data: dict[str, Any] | None = None,
    ) -> None:
        if self._tracer is not None:
            self._tracer.emit(kind, status=status, latency_ms=latency_ms, data=data)

    async def discover_all(self) -> tuple[list[ToolSpec], list[ServerFailure]]:
        """Connect every enabled server sequentially and discover its tools.

        A failure on one server is recorded and does not prevent discovery from
        the others. Tool schemas and annotations are refreshed for every run;
        persistent sessions only remove transport startup and initialization.
        """
        all_tools: list[ToolSpec] = []
        failures: list[ServerFailure] = []
        for name in sorted(self._configs):
            config = self._configs[name]
            if not config.enabled:
                continue
            started = time.perf_counter()
            server_tools = await self._discover_one(name, config)
            latency = round((time.perf_counter() - started) * 1000, 3)
            if isinstance(server_tools, ServerFailure):
                failures.append(server_tools)
                continue
            all_tools.extend(server_tools)
            self._emit(
                EventKind.MCP_DISCOVER,
                status=EventStatus.OK,
                latency_ms=latency,
                data={"server": name, "tools": len(server_tools)},
            )
        self._failures = failures
        return all_tools, failures

    async def _discover_one(
        self, name: str, config: ServerConfig
    ) -> list[ToolSpec] | ServerFailure:
        started = time.perf_counter()
        missing = [env for env in config.required_env if not os.environ.get(env)]
        if missing:
            failure = ServerFailure(
                server=name,
                code="missing_environment",
                message="Missing required environment variables: " + ", ".join(missing),
            )
            self._emit(
                EventKind.MCP_CONNECT,
                status=EventStatus.ERROR,
                latency_ms=round((time.perf_counter() - started) * 1000, 3),
                data={"server": name, "transport": config.transport, "error": failure.message},
            )
            return failure

        connection: MCPServerConnection | MCPServerSessionLease = (
            await self._session_pool.acquire(name, config)
            if self._session_pool is not None
            else MCPServerConnection(name, config)
        )
        try:
            await connection.connect()
        except BaseException as exc:
            with suppress(BaseException):
                await connection.aclose()
            if isinstance(exc, asyncio.CancelledError):
                raise
            failure = ServerFailure(
                server=name, code="connection_error", message=_safe_message(exc)
            )
            self._emit(
                EventKind.MCP_CONNECT,
                status=EventStatus.ERROR,
                latency_ms=round((time.perf_counter() - started) * 1000, 3),
                data={"server": name, "transport": config.transport, "error": failure.message},
            )
            return failure

        self._emit(
            EventKind.MCP_CONNECT,
            status=EventStatus.OK,
            latency_ms=round((time.perf_counter() - started) * 1000, 3),
            data={
                "server": name,
                "transport": config.transport,
                "session_reused": bool(getattr(connection, "session_reused", False)),
            },
        )
        # Fresh annotations feed authorization and risk handling. Reuse the
        # session, not a stale tools/list snapshot.
        try:
            tools = await connection.list_tools()
        except BaseException as exc:
            await connection.aclose()
            if isinstance(exc, asyncio.CancelledError):
                raise
            failure = ServerFailure(server=name, code="discovery_error", message=_safe_message(exc))
            self._emit(
                EventKind.MCP_DISCOVER,
                status=EventStatus.ERROR,
                data={"server": name, "error": failure.message},
            )
            return failure
        self._connections[name] = connection
        return tools

    async def call_tool(
        self, spec: ToolSpec, arguments: dict[str, Any], *, retry_safe: bool = False
    ) -> ToolCallResult:
        connection = self._connections.get(spec.server)
        if connection is None:
            raise MCPConnectionError(
                f"MCP server {spec.server!r} is not connected", server=spec.server
            )
        config = self._configs[spec.server]
        # The invoker supplies this only after local policy classifies the call
        # as read-only. Remote idempotent hints do not make a mutation replayable.
        attempts = (config.max_retries + 1) if retry_safe else 1
        last_error: MCPConnectionError | None = None
        for attempt in range(attempts):
            try:
                return await connection.call_tool(spec.name, arguments)
            except MCPConnectionError as exc:
                last_error = exc
                if attempt + 1 < attempts:
                    await asyncio.sleep(0.1 * (2**attempt))
                    if self._reserve_retry:
                        self._reserve_retry(spec)
                    continue
                raise
        assert last_error is not None  # pragma: no cover - loop always returns or raises
        raise last_error

    async def aclose(self) -> None:
        for name in reversed(self._connections):
            connection = self._connections[name]
            try:
                await connection.aclose()
            except BaseException as exc:
                if isinstance(exc, asyncio.CancelledError):
                    raise
                self._emit(
                    EventKind.MCP_CLOSED,
                    status=EventStatus.ERROR,
                    data={"server": name, "error": _safe_message(exc)},
                )
                continue
            if isinstance(connection, MCPServerSessionLease):
                self._emit(
                    EventKind.MCP_RELEASED,
                    status=EventStatus.OK,
                    data={"server": name, "session_retained": True},
                )
            else:
                self._emit(EventKind.MCP_CLOSED, status=EventStatus.OK, data={"server": name})
        self._connections.clear()
        return None

    async def __aenter__(self) -> MCPManager:
        return self

    async def __aexit__(self, *exc_info: object) -> None:
        await self.aclose()


__all__ = [
    "MCPError",
    "MCPManager",
    "MCPServerConnection",
    "MCPServerSessionLease",
    "MCPServerSessionPool",
    "ServerFailure",
]
