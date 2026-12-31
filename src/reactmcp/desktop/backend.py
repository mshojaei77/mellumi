"""Concrete backend operations behind the desktop JSON-RPC methods."""

from __future__ import annotations

import asyncio
import importlib.util
import os
import platform
import sys
import uuid
from collections.abc import Awaitable, Callable, MutableMapping
from contextlib import suppress
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from reactmcp.core.config import (
    HttpServerConfig,
    ModelProvider,
    ModelSettings,
    ReActMCPConfig,
    ServerConfig,
    StdioServerConfig,
    load_config,
)
from reactmcp.core.security import redact_text, sanitize_text
from reactmcp.desktop.credentials import CredentialStoreUnavailable, CredentialVault
from reactmcp.desktop.events import approval_required
from reactmcp.desktop.protocol import BACKEND_VERSION, event
from reactmcp.mcp.manager import MCPManager
from reactmcp.personal import (
    AgentTurnRunner,
    ChatService,
    IntegrationStore,
    PersonalStore,
    TaskEngine,
    TaskStore,
)
from reactmcp.personal.assistant import AgentTurnError, apply_provider_profile
from reactmcp.personal.sessions import TurnRunner
from reactmcp.personal.storage import GoalStatus, MemoryKind, default_db_path

Emitter = Callable[[object], None]
_PROVIDER_NAMES = frozenset({"compatible", "openai", "openrouter", "ollama", "vllm"})
_DEFAULT_RUN_BUDGET_USD = 0.25
_DEFAULT_ASSISTANT_NAME = "Mellumi"
_LEGACY_DEFAULT_ASSISTANT_NAME = "ReActor"
_APPROVAL_TTL_SECONDS = 120


@dataclass
class _PendingApproval:
    execution_id: str
    operation_fingerprint: str
    policy_revision: str
    future: asyncio.Future[bool]


class Backend:
    def request_shutdown(self) -> None:
        self.shutdown()

    def approve(self, params: dict[str, Any]) -> dict[str, Any]:
        request_id = params.get("request_id")
        execution_id = params.get("execution_id")
        operation_fingerprint = params.get("operation_fingerprint")
        policy_revision = params.get("policy_revision")
        approved = params.get("approved")
        if not isinstance(request_id, str) or not request_id.strip():
            raise ValueError("request_id must be a non-empty string")
        if not isinstance(execution_id, str) or not execution_id.strip():
            raise ValueError("execution_id must be a non-empty string")
        if not isinstance(operation_fingerprint, str) or not operation_fingerprint.strip():
            raise ValueError("operation_fingerprint must be a non-empty string")
        if not isinstance(policy_revision, str) or not policy_revision.strip():
            raise ValueError("policy_revision must be a non-empty string")
        if not isinstance(approved, bool):
            raise ValueError("approved must be a boolean")

        pending = self._pending_approvals.get(request_id)
        if (
            pending is None
            or pending.execution_id != execution_id
            or pending.operation_fingerprint != operation_fingerprint
            or pending.policy_revision != policy_revision
        ):
            raise ValueError("Approval request is no longer pending for this operation")
        record = self.store.resolve_approval_request(
            request_id=request_id,
            owner_id=execution_id,
            approved=approved,
            now=_utc_now(),
            operation_fingerprint=operation_fingerprint,
            policy_revision=policy_revision,
        )
        if record is None:
            raise ValueError("Approval request does not match the pending operation")
        resolved = record["state"] == "approved"
        if not pending.future.done():
            pending.future.set_result(resolved)
        self._emit_event(
            "approval.resolved",
            {
                "request_id": request_id,
                "execution_id": execution_id,
                "state": record["state"],
            },
            correlation_id=request_id,
        )
        return {
            "request_id": request_id,
            "state": record["state"],
            "approved": resolved,
        }

    def __init__(
        self,
        *,
        config_path: str | None = None,
        db_path: str | Path | None = None,
        emit: Emitter | None = None,
        runner: TurnRunner | None = None,
        env: dict[str, str] | None = None,
        load_env_file: bool = True,
    ) -> None:
        self.version = BACKEND_VERSION
        self.config_path = config_path or os.environ.get("REACTOR_CONFIG") or None
        self.db_path = Path(db_path or os.environ.get("REACTOR_DB_PATH") or default_db_path())
        self._emit = emit
        self._env = env
        self._runtime_env: MutableMapping[str, str] = env if env is not None else os.environ
        self._load_env_file = load_env_file
        self._credential_vault = CredentialVault()
        self._credential_store_available = False
        self._vault_env_names: set[str] = set()
        self._credential_original_env: dict[str, str | None] = {}
        self._executions: dict[str, asyncio.Task[Any]] = {}
        self._configuration_lock = asyncio.Lock()
        self._shutting_down = False
        self._stores_closed = False
        self._runner_closed = False

        self.store = PersonalStore(self.db_path)
        self.store.interrupt_in_progress_turns()
        self.store.expire_unresolved_approval_requests()
        self._pending_approvals: dict[str, _PendingApproval] = {}
        preferences = self.store.get_app_settings()
        stored_profile = preferences.get("provider_profile")
        self._provider_profile = (
            self._validate_provider_profile(
                stored_profile.get("provider"),
                stored_profile.get("model"),
                stored_profile.get("base_url"),
                stored_profile.get("max_usd", _DEFAULT_RUN_BUDGET_USD),
            )
            if isinstance(stored_profile, dict)
            else None
        )
        configured_limit = self._configured_budget_ceiling()
        self._provider_budget_usd = (
            min(self._provider_profile["max_usd"], configured_limit)
            if self._provider_profile is not None
            else configured_limit
        )
        self._history_limit = self._bounded_setting(
            preferences.get("history_limit"), default=8, minimum=1, maximum=100
        )
        self._memory_limit = self._bounded_setting(
            preferences.get("memory_limit"), default=5, minimum=0, maximum=50
        )
        stored_assistant_name = preferences.get("assistant_name")
        if stored_assistant_name == _LEGACY_DEFAULT_ASSISTANT_NAME:
            stored_assistant_name = _DEFAULT_ASSISTANT_NAME
            self.store.update_app_settings({"assistant_name": stored_assistant_name})
        self._assistant_name = self._assistant_name_setting(stored_assistant_name)
        self._onboarding_complete = preferences.get("onboarding_complete") is True
        self._include_memory = preferences.get("include_memory") is not False
        self.tasks = TaskStore(self.db_path)
        self.integrations = IntegrationStore(self.db_path)
        self.chat = ChatService(
            self.store,
            runner
            or AgentTurnRunner(
                self.config_path,
                max_usd=self._provider_budget_usd,
                env=self._runtime_env,
                load_env_file=self._load_env_file,
                provider_profile=self._provider_profile,
            ),
            history_limit=self._history_limit,
            memory_limit=self._memory_limit,
        )
        self._task_engine = TaskEngine(
            self.tasks,
            {"agent": self._run_scheduled_task},
            max_concurrency=1,
        )
        self._task_engine_started = False
        self._load_os_credentials()

    @property
    def task_engine_active(self) -> bool:
        return self._task_engine_started and not self._shutting_down

    async def start(self) -> None:
        if self._shutting_down:
            raise RuntimeError("backend is shutting down")
        if self._task_engine_started:
            return
        await self._sync_runtime_integrations()
        # A previous desktop process owned every persisted "running" state.
        # Its outcome is unknown, so require explicit review before any resume.
        self.tasks.recover_stale_running(lease_seconds=0)
        await self._task_engine.start()
        self._task_engine_started = True

    async def stop(self) -> None:
        await self.aclose()

    async def _run_scheduled_task(self, task: dict[str, Any], token: Any) -> str:
        runner = self.chat._runner
        run = getattr(runner, "run", None)
        if not callable(run):
            raise RuntimeError("the configured agent runner cannot execute background tasks")

        async with self._configuration_lock:
            await self._sync_runtime_integrations()
            run_task = asyncio.create_task(run(str(task["prompt"]), [], ""))
        cancel_waiter = asyncio.create_task(token.wait())
        try:
            done, _ = await asyncio.wait(
                (run_task, cancel_waiter),
                return_when=asyncio.FIRST_COMPLETED,
            )
            if cancel_waiter in done and not run_task.done():
                run_task.cancel()
                await asyncio.gather(run_task, return_exceptions=True)
                return "cancelled"
            result = await run_task
            if not isinstance(result, str):
                raise TypeError("the configured agent runner returned a non-text task result")
            return result
        finally:
            for pending in (run_task, cancel_waiter):
                if not pending.done():
                    pending.cancel()
            await asyncio.gather(run_task, cancel_waiter, return_exceptions=True)

    @staticmethod
    def _bounded_setting(value: Any, *, default: int, minimum: int, maximum: int) -> int:
        if not isinstance(value, int) or isinstance(value, bool) or not minimum <= value <= maximum:
            return default
        return value

    def _load_os_credentials(self) -> None:
        self._credential_store_available = self._credential_vault.is_available()
        if not self._credential_store_available:
            return
        try:
            config = self._load_config()
        except Exception:
            return
        if config is None:
            return
        environment = self._credential_environment()
        for model in config.models.values():
            env_name = model.resolved_api_key_env
            if not env_name:
                continue
            try:
                secret = self._credential_vault.get(env_name)
            except CredentialStoreUnavailable:
                self._credential_store_available = False
                return
            if secret:
                self._vault_env_names.add(env_name)
                if not environment.get(env_name):
                    self._credential_original_env.setdefault(env_name, None)
                    environment[env_name] = secret

    def _credential_environment(self) -> MutableMapping[str, str]:
        return self._env if self._env is not None else os.environ

    @property
    def streaming(self) -> bool:
        runner = self.chat._runner
        if not callable(getattr(runner, "run_stream", None)):
            return False
        return bool(getattr(runner, "supports_streaming", True))

    # ------------------------------------------------------------------
    def _emit_event(
        self, name: str, payload: dict[str, Any], *, correlation_id: str | None = None
    ) -> None:
        if self._emit is not None:
            self._emit(event(name, payload, correlation_id=correlation_id))

    def log_error(self, method: str, exc: BaseException) -> None:
        # Diagnostics only; never send exception text or locals to the client.
        print(
            f"[desktop] {method}: {type(exc).__name__}",
            file=sys.stderr,
            flush=True,
        )

    def public_error(self, method: str, exc: BaseException) -> tuple[str, str]:
        if method != "chat.send":
            if method in {"provider.credential.set", "provider.credential.delete"}:
                if isinstance(exc, CredentialStoreUnavailable):
                    return (
                        "CREDENTIAL_STORE_UNAVAILABLE",
                        "Mellumi could not access a recommended operating-system credential store.",
                    )
                return (
                    "CREDENTIAL_STORE_ERROR",
                    "The provider credential could not be updated in the operating-system store.",
                )
            return "INTERNAL_ERROR", "The request could not be completed."
        if isinstance(exc, AgentTurnError):
            return "PROVIDER_ERROR", exc.public_message

        type_name = type(exc).__name__
        connection_message = (
            "The configured model provider could not be reached. "
            "Check the endpoint and network connection."
        )
        credential_message = (
            "The configured provider rejected its credential. "
            "Check the credential reference in your local configuration."
        )
        messages = {
            "APIConnectionError": connection_message,
            "ConnectError": connection_message,
            "ConnectionError": connection_message,
            "AuthenticationError": credential_message,
            "PermissionDeniedError": credential_message,
            "RateLimitError": (
                "The configured model provider is rate-limiting requests. Try again later."
            ),
            "APITimeoutError": (
                "The configured model provider timed out. Try again if appropriate."
            ),
            "TimeoutError": "The configured model provider timed out. Try again if appropriate.",
            "ConfigurationError": (
                "The model configuration could not be loaded. Check the local configuration file."
            ),
        }
        return "PROVIDER_ERROR", messages.get(
            type_name,
            "The configured model request failed. Check the provider configuration and try again.",
        )

    def new_id(self) -> str:
        return uuid.uuid4().hex

    # ------------------------------------------------------------------
    async def health(self) -> dict[str, Any]:
        config_path = self.config_path
        config_exists = (
            await asyncio.to_thread(Path(config_path).exists) if config_path is not None else False
        )
        return {
            "ok": True,
            "protocol_version": 1,
            "backend_version": self.version,
            "python": platform.python_version(),
            "database": {
                "path": str(self.db_path),
                "exists": self.db_path.exists(),
                "writable": os.access(self.db_path.parent, os.W_OK),
            },
            "config": {
                "path": config_path,
                "exists": config_exists,
            },
            "runtime": {
                "task_engine": self.task_engine_active,
                "chat_service": True,
                "agent_extra_installed": _agent_extra_installed(),
                "bundled_runtime": bool(getattr(sys, "frozen", False)),
            },
            "active_executions": len(self._executions),
            "streaming_supported": self.streaming,
        }

    # ------------------------------------------------------------------
    async def chat_send(
        self,
        text: str,
        *,
        conversation_id: str | None,
        include_memory: bool | None,
        execution_id: str,
    ) -> dict[str, Any]:
        task = asyncio.current_task()
        if not task:
            raise RuntimeError("chat execution has no owning task")
        async with self._configuration_lock:
            if execution_id in self._executions:
                raise ValueError("Execution ID already active")
            await self._sync_runtime_integrations()
            self._executions[execution_id] = task
        self._emit_event(
            "chat.activity",
            {"execution_id": execution_id, "phase": "preparing", "label": "Preparing your answer"},
            correlation_id=execution_id,
        )
        try:
            if conversation_id is None:
                conversation_id = self.chat.new_conversation(text[:64])

            sequence = 0

            def emit_delta(delta: str) -> None:
                nonlocal sequence
                # Keep each line comfortably below the 1 MiB IPC frame limit.
                for start in range(0, len(delta), 16_384):
                    piece = delta[start : start + 16_384]
                    self._emit_event(
                        "chat.delta",
                        {
                            "execution_id": execution_id,
                            "conversation_id": conversation_id,
                            "sequence": sequence,
                            "delta": piece,
                        },
                        correlation_id=execution_id,
                    )
                    sequence += 1

            def emit_accepted(user_message_id: str) -> None:
                self._emit_event(
                    "chat.started",
                    {
                        "execution_id": execution_id,
                        "conversation_id": conversation_id,
                        "user_message_id": user_message_id,
                    },
                    correlation_id=execution_id,
                )

            result = await self.chat.send(
                conversation_id,
                text,
                include_memory=self._include_memory if include_memory is None else include_memory,
                execution_id=execution_id,
                on_delta=emit_delta if self.streaming else None,
                on_accepted=emit_accepted,
                approval_handler=self._approval_handler(execution_id)
                if callable(getattr(self.chat._runner, "run_with_approval", None))
                else None,
            )
            self._emit_event(
                "chat.completed",
                {
                    "execution_id": execution_id,
                    "conversation_id": conversation_id,
                    "reply": result.reply,
                    "context_chars": result.context_chars,
                    "context_truncated": result.context_truncated,
                    "memory_ids": list(result.memory_ids),
                },
                correlation_id=execution_id,
            )
            return {
                "execution_id": execution_id,
                "conversation_id": conversation_id,
                "reply": result.reply,
                "user_message_id": result.user_message_id,
                "assistant_message_id": result.assistant_message_id,
                "context_chars": result.context_chars,
                "context_truncated": result.context_truncated,
                "memory_ids": list(result.memory_ids),
                "elapsed_ms": result.elapsed_ms,
            }
        except asyncio.CancelledError:
            self._emit_event(
                "chat.cancelled",
                {"execution_id": execution_id, "conversation_id": conversation_id},
                correlation_id=execution_id,
            )
            raise
        except Exception as exc:
            error_code, public_message = self.public_error("chat.send", exc)
            self._emit_event(
                "chat.failed",
                {
                    "execution_id": execution_id,
                    "conversation_id": conversation_id,
                    "error_code": error_code,
                    "error": public_message,
                },
                correlation_id=execution_id,
            )
            raise
        finally:
            self._executions.pop(execution_id, None)

    def _approval_handler(self, execution_id: str) -> Callable[[Any], Awaitable[bool]]:
        async def request_approval(request: Any) -> bool:
            if self._emit is None or getattr(request, "run_id", None) != execution_id:
                return False
            request_id = self.new_id()
            created = datetime.now(UTC).replace(microsecond=0)
            expires = created + timedelta(seconds=_APPROVAL_TTL_SECONDS)
            created_at = created.isoformat(timespec="seconds")
            expires_at = expires.isoformat(timespec="seconds")
            operation_fingerprint = str(getattr(request, "operation_fingerprint", ""))
            policy_revision = str(getattr(request, "policy_revision", ""))
            if not _is_sha256(operation_fingerprint) or not _is_sha256(policy_revision):
                return False
            preview = getattr(request, "preview_arguments", None)
            if not isinstance(preview, dict):
                preview = {"_preview": "[argument preview unavailable]"}
            stored_preview = {
                "tool_id": sanitize_text(
                    str(getattr(request, "tool_id", "unknown tool")), max_chars=256
                )[0],
                "tool_name": sanitize_text(
                    str(getattr(request, "tool_name", "unknown tool")), max_chars=128
                )[0],
                "description": sanitize_text(
                    str(getattr(request, "description", "")), max_chars=800
                )[0],
                "reason": sanitize_text(
                    str(getattr(request, "reason", "Approval is required")), max_chars=800
                )[0],
                "target": sanitize_text(str(getattr(request, "target", "")), max_chars=128)[0],
                "arguments": preview,
            }
            self.store.create_approval_request(
                request_id=request_id,
                owner_id=execution_id,
                run_id=execution_id,
                operation_fingerprint=operation_fingerprint,
                policy_revision=policy_revision,
                preview=stored_preview,
                created_at=created_at,
                expires_at=expires_at,
            )
            future: asyncio.Future[bool] = asyncio.get_running_loop().create_future()
            pending = _PendingApproval(
                execution_id=execution_id,
                operation_fingerprint=operation_fingerprint,
                policy_revision=policy_revision,
                future=future,
            )
            self._pending_approvals[request_id] = pending
            try:
                details: dict[str, object] = {
                    "execution_id": execution_id,
                    "run_id": execution_id,
                    "tool_id": str(getattr(request, "tool_id", "unknown tool")),
                    "tool_name": str(getattr(request, "tool_name", "unknown tool")),
                    "description": str(getattr(request, "description", "")),
                    "reason": str(getattr(request, "reason", "Approval is required")),
                    "risk_score": getattr(request, "risk_score", None),
                    "target": str(getattr(request, "target", "")),
                    "estimated_cost_usd": float(getattr(request, "estimated_cost_usd", 0.0)),
                    "cost_known": bool(getattr(request, "cost_known", False)),
                    "operation_fingerprint": operation_fingerprint,
                    "policy_revision": policy_revision,
                    "preview_arguments": preview,
                    "expires_at": expires_at,
                }
                self._emit(approval_required(request_id, details))
                return await asyncio.wait_for(asyncio.shield(future), timeout=_APPROVAL_TTL_SECONDS)
            except TimeoutError:
                record = self.store.resolve_approval_request(
                    request_id=request_id,
                    owner_id=execution_id,
                    approved=False,
                    now=expires_at,
                    operation_fingerprint=operation_fingerprint,
                    policy_revision=policy_revision,
                )
                self._emit_event(
                    "approval.resolved",
                    {
                        "request_id": request_id,
                        "execution_id": execution_id,
                        "state": record["state"] if record is not None else "expired",
                    },
                    correlation_id=request_id,
                )
                return False
            finally:
                self._pending_approvals.pop(request_id, None)
                if not future.done():
                    with suppress(Exception):
                        self.store.resolve_approval_request(
                            request_id=request_id,
                            owner_id=execution_id,
                            approved=False,
                            now=_utc_now(),
                            operation_fingerprint=operation_fingerprint,
                            policy_revision=policy_revision,
                        )
                    future.cancel()

        return request_approval

    async def cancel_execution(self, execution_id: str) -> bool:
        task = self._executions.get(execution_id)
        if task is None or task.done():
            return False
        task.cancel()
        return True

    async def chat_history(self, conversation_id: str, *, limit: int) -> list[dict[str, Any]]:
        return self.store.list_messages(conversation_id, limit=limit)

    async def conversations(self, *, limit: int) -> list[dict[str, Any]]:
        return self.store.list_conversations(limit)

    async def main_conversation(self) -> dict[str, Any]:
        return self.store.ensure_main_conversation()

    async def create_conversation(self, title: str) -> dict[str, Any]:
        conversation_id = self.chat.new_conversation(title)
        conversation = self.store.get_conversation(conversation_id)
        if conversation is None:
            raise RuntimeError("created conversation could not be loaded")
        return conversation

    async def rename_conversation(self, conversation_id: str, title: str) -> bool:
        return self.store.rename_conversation(conversation_id, title)

    async def delete_conversation(self, conversation_id: str) -> bool:
        return self.store.delete_conversation(conversation_id)

    # ------------------------------------------------------------------
    async def settings_get(self) -> dict[str, Any]:
        return {
            "config_path": self.config_path,
            "data_dir": str(self.db_path.parent),
            "history_limit": self._history_limit,
            "memory_limit": self._memory_limit,
            "assistant_name": self._assistant_name,
            "onboarding_complete": self._onboarding_complete,
            "include_memory": self._include_memory,
            "streaming_supported": self.streaming,
            "active_executions": len(self._executions),
        }

    async def settings_update(
        self,
        *,
        history_limit: int | None,
        memory_limit: int | None,
        assistant_name: str | None = None,
        onboarding_complete: bool | None = None,
        include_memory: bool | None = None,
    ) -> dict[str, Any]:
        if history_limit is not None:
            if not isinstance(history_limit, int) or isinstance(history_limit, bool):
                raise ValueError("history_limit must be an integer")
            if not 1 <= history_limit <= 100:
                raise ValueError("history_limit must be between 1 and 100")
        if memory_limit is not None:
            if not isinstance(memory_limit, int) or isinstance(memory_limit, bool):
                raise ValueError("memory_limit must be an integer")
            if not 0 <= memory_limit <= 50:
                raise ValueError("memory_limit must be between 0 and 50")
        if assistant_name is not None:
            assistant_name = self._assistant_name_setting(assistant_name, strict=True)
        if onboarding_complete is not None and not isinstance(onboarding_complete, bool):
            raise ValueError("onboarding_complete must be a boolean")
        if include_memory is not None and not isinstance(include_memory, bool):
            raise ValueError("include_memory must be a boolean")
        updates: dict[str, Any] = {}
        if history_limit is not None:
            updates["history_limit"] = history_limit
        if memory_limit is not None:
            updates["memory_limit"] = memory_limit
        if assistant_name is not None:
            updates["assistant_name"] = assistant_name
        if onboarding_complete is not None:
            updates["onboarding_complete"] = onboarding_complete
        if include_memory is not None:
            updates["include_memory"] = include_memory
        self.store.update_app_settings(updates)
        if history_limit is not None:
            self._history_limit = history_limit
            self.chat._history_limit = history_limit
        if memory_limit is not None:
            self._memory_limit = memory_limit
            self.chat._memory_limit = memory_limit
        if assistant_name is not None:
            self._assistant_name = assistant_name
        if onboarding_complete is not None:
            self._onboarding_complete = onboarding_complete
        if include_memory is not None:
            self._include_memory = include_memory
        return await self.settings_get()

    @staticmethod
    def _assistant_name_setting(value: Any, *, strict: bool = False) -> str:
        if not isinstance(value, str):
            if strict:
                raise ValueError("assistant_name must be a string")
            return _DEFAULT_ASSISTANT_NAME
        name = value.strip()
        if not name or len(name) > 40 or any(ord(character) < 0x20 for character in name):
            if strict:
                raise ValueError("assistant_name must contain 1 to 40 printable characters")
            return _DEFAULT_ASSISTANT_NAME
        return name

    # ------------------------------------------------------------------
    async def approval_history(self, *, limit: int) -> list[dict[str, Any]]:
        return self.store.list_approval_requests(limit=limit)

    async def memory_list(self, *, kind: MemoryKind | None, limit: int) -> list[dict[str, Any]]:
        return self.store.list_memories(kind=kind, limit=limit)

    async def memory_search(
        self, query: str, *, kind: MemoryKind | None, limit: int
    ) -> list[dict[str, Any]]:
        return self.store.search_memories(query, kind=kind, limit=limit)

    async def memory_add(self, *, kind: MemoryKind, content: str, context: str) -> str:
        return self.store.add_memory(kind, content, context=context, source="user")

    async def memory_update(self, memory_id: str, *, changes: dict[str, str]) -> bool:
        return self.store.update_memory(memory_id, **changes)

    async def memory_delete(self, memory_id: str) -> bool:
        return self.store.delete_memory(memory_id)

    async def memory_clear(self) -> int:
        return self.store.clear_memories()

    async def goals_list(self, *, status: GoalStatus | None, limit: int) -> list[dict[str, Any]]:
        return self.store.list_goals(status=status, limit=limit)

    async def goals_get(self, goal_id: str) -> dict[str, Any] | None:
        return self.store.get_goal(goal_id)

    async def goals_create(
        self, *, title: str, description: str, target_at: str | None
    ) -> dict[str, Any]:
        return self.store.create_goal(title, description, target_at=target_at)

    async def goals_update(self, goal_id: str, *, changes: dict[str, Any]) -> bool:
        return self.store.update_goal(goal_id, **changes)

    async def goals_link(self, goal_id: str, entity_type: str, entity_id: str) -> bool:
        return self.store.link_goal(goal_id, entity_type, entity_id)

    async def goals_delete(self, goal_id: str) -> bool:
        return self.store.delete_goal(goal_id)

    async def artifacts_list(self, *, limit: int) -> list[dict[str, Any]]:
        return self.store.list_artifacts(limit=limit)

    async def artifacts_get(self, artifact_id: str) -> dict[str, Any] | None:
        return self.store.get_artifact(artifact_id)

    async def artifacts_create(self, *, title: str, content: str) -> dict[str, Any]:
        artifact = self.store.create_artifact(title, content)
        self._emit_event(
            "artifact.created",
            {
                "artifact_id": artifact["id"],
                "title": artifact["title"],
                "created_at": artifact["created_at"],
            },
            correlation_id=artifact["id"],
        )
        return artifact

    async def artifacts_update(
        self,
        artifact_id: str,
        *,
        changes: dict[str, str],
    ) -> dict[str, Any] | None:
        if not self.store.update_artifact(artifact_id, **changes):
            return None
        artifact = self.store.get_artifact(artifact_id)
        if artifact is None:
            return None
        self._emit_event(
            "artifact.updated",
            {
                "artifact_id": artifact["id"],
                "title": artifact["title"],
                "updated_at": artifact["updated_at"],
            },
            correlation_id=artifact["id"],
        )
        return artifact

    async def artifacts_delete(self, artifact_id: str) -> bool:
        deleted = self.store.delete_artifact(artifact_id)
        if deleted:
            self._emit_event(
                "artifact.deleted",
                {"artifact_id": artifact_id},
                correlation_id=artifact_id,
            )
        return deleted

    # ------------------------------------------------------------------
    def _load_config(self) -> Any | None:
        config: ReActMCPConfig | None = None
        if self.config_path:
            path = Path(self.config_path)
            if path.exists():
                config = load_config(
                    self.config_path,
                    env=self._runtime_env,
                    load_env_file=self._load_env_file,
                )
        if self._provider_profile is not None:
            return apply_provider_profile(config, self._provider_profile)
        return config

    def _configured_budget_ceiling(self) -> float:
        try:
            config = self._load_config()
        except Exception:
            return _DEFAULT_RUN_BUDGET_USD
        if config is None:
            return _DEFAULT_RUN_BUDGET_USD
        return min(_DEFAULT_RUN_BUDGET_USD, config.execution.max_usd)

    @staticmethod
    def _validate_provider_profile(
        provider: Any, model: Any, base_url: Any, max_usd: Any
    ) -> dict[str, Any]:
        if not isinstance(provider, str) or provider not in _PROVIDER_NAMES:
            raise ValueError("provider must be compatible, openai, openrouter, ollama, or vllm")
        if (
            not isinstance(model, str)
            or not model.strip()
            or len(model.strip()) > 256
            or any(character.isspace() or ord(character) < 0x20 for character in model)
        ):
            raise ValueError("model must be a non-empty string of at most 256 characters")
        if base_url is not None:
            if not isinstance(base_url, str) or not base_url.strip() or len(base_url) > 2048:
                raise ValueError("base_url must be a valid absolute HTTP(S) URL")
            base_url = base_url.strip().rstrip("/")
            if any(character.isspace() or ord(character) < 0x20 for character in base_url):
                raise ValueError("base_url must not contain whitespace or control characters")
            parsed = urlsplit(base_url)
            if parsed.query or parsed.fragment:
                raise ValueError("base_url must not contain a query or fragment")
            try:
                ModelSettings(
                    provider=ModelProvider.CUSTOM,
                    model=model.strip(),
                    base_url=base_url,
                )
            except ValueError as exc:
                raise ValueError("base_url must be a valid absolute HTTP(S) URL") from exc
            hostname = (parsed.hostname or "").lower()
            local_host = hostname in {"localhost", "127.0.0.1", "::1"} or hostname.startswith(
                "127."
            )
            if parsed.scheme == "http" and not local_host:
                raise ValueError("remote provider endpoints must use HTTPS")
        if provider == "compatible" and base_url is None:
            raise ValueError("base_url is required for a compatible provider")
        if (
            not isinstance(max_usd, (int, float))
            or isinstance(max_usd, bool)
            or not 0 < max_usd <= _DEFAULT_RUN_BUDGET_USD
        ):
            raise ValueError("max_usd must be greater than 0 and at most 0.25")
        return {
            "provider": provider,
            "model": model.strip(),
            "base_url": base_url,
            "max_usd": float(max_usd),
        }

    async def provider_configure(
        self,
        *,
        provider: str,
        model: str,
        base_url: str | None,
        max_usd: float,
    ) -> dict[str, Any]:
        profile = self._validate_provider_profile(provider, model, base_url, max_usd)
        async with self._configuration_lock:
            if self._executions or self.tasks.list_tasks(state="running", limit=1):
                raise ValueError("provider settings cannot change while an execution is active")
            budget_ceiling = self._configured_budget_ceiling()
            if profile["max_usd"] > budget_ceiling:
                raise ValueError(
                    f"max_usd cannot exceed the configured per-run limit of {budget_ceiling:g}"
                )

            # Validate the resulting runtime config before making the new profile durable.
            apply_provider_profile(self._load_config(), profile)
            runner = self.chat._runner
            reconfigure = getattr(runner, "configure_provider_profile", None)
            previous_profile = self._provider_profile
            previous_budget = self._provider_budget_usd
            runtime_updated = False
            try:
                if callable(reconfigure):
                    await reconfigure(profile, max_usd=profile["max_usd"])
                    runtime_updated = True
                self.store.update_app_settings({"provider_profile": profile})
            except Exception:
                if runtime_updated and callable(reconfigure):
                    with suppress(Exception):
                        await reconfigure(previous_profile, max_usd=previous_budget)
                raise
            self._provider_profile = profile
            self._provider_budget_usd = profile["max_usd"]
            self._load_os_credentials()
        return await self.provider_status()

    async def provider_list(self) -> dict[str, Any]:
        config = self._load_config()
        if config is None:
            return {"configured": False, "models": [], "default_model": None}
        models = [
            {
                "name": name,
                "provider": model.provider.value,
                "model": model.model,
                "base_url": model.resolved_base_url,
                "streaming": model.capabilities.streaming,
            }
            for name, model in config.models.items()
        ]
        return {
            "configured": True,
            "default_model": config.default_model,
            "models": models,
        }

    async def provider_status(self) -> dict[str, Any]:
        config = self._load_config()
        if config is None:
            return {
                "configured": False,
                "reason": "no configuration file",
                "streaming": False,
                "credential_store_available": self._credential_store_available,
                "max_usd": self._provider_budget_usd,
            }
        model = config.models.get(config.default_model)
        if model is None:
            return {
                "configured": False,
                "reason": "default model missing",
                "streaming": False,
                "credential_store_available": self._credential_store_available,
                "max_usd": self._provider_budget_usd,
            }
        env_name = model.resolved_api_key_env
        has_key = bool(env_name and self._runtime_env.get(env_name))
        return {
            "configured": True,
            "default_model": config.default_model,
            "provider": (
                self._provider_profile["provider"]
                if self._provider_profile is not None
                else "compatible"
                if model.provider is ModelProvider.CUSTOM
                else model.provider.value
            ),
            "model": model.model,
            "api_key_env": env_name,
            "has_api_key": has_key,
            "base_url": model.resolved_base_url,
            "agent_runtime_available": _agent_extra_installed(),
            "streaming": self.streaming and model.capabilities.streaming,
            "credential_store_available": self._credential_store_available,
            "credential_in_vault": bool(env_name and env_name in self._vault_env_names),
            "max_usd": self._provider_budget_usd,
        }

    def _default_provider_key_env(self) -> str:
        config = self._load_config()
        if config is None:
            raise ValueError("provider configuration is not available")
        model = config.models.get(config.default_model)
        if model is None:
            raise ValueError("the default provider model is not configured")
        env_name = model.resolved_api_key_env
        if not isinstance(env_name, str) or not env_name:
            raise ValueError("the configured provider does not use an API credential")
        return env_name

    async def provider_credential_set(self, secret: str) -> dict[str, Any]:
        env_name = self._default_provider_key_env()
        environment = self._credential_environment()
        self._credential_original_env.setdefault(env_name, environment.get(env_name))
        self._credential_vault.set(env_name, secret)
        environment[env_name] = secret
        self._vault_env_names.add(env_name)
        self._credential_store_available = True
        return {"stored": True, "api_key_env": env_name}

    async def provider_credential_delete(self) -> dict[str, Any]:
        env_name = self._default_provider_key_env()
        deleted = self._credential_vault.delete(env_name)
        self._vault_env_names.discard(env_name)
        if env_name in self._credential_original_env:
            original = self._credential_original_env.pop(env_name)
            environment = self._credential_environment()
            if original is None:
                environment.pop(env_name, None)
            else:
                environment[env_name] = original
        return {"deleted": deleted, "api_key_env": env_name}

    # ------------------------------------------------------------------
    async def task_list(self, *, limit: int) -> list[dict[str, Any]]:
        return self.tasks.list_tasks(limit=limit)

    async def task_get(self, task_id: str) -> dict[str, Any] | None:
        return self.tasks.get_task(task_id)

    async def task_history(self, task_id: str, *, limit: int) -> list[dict[str, Any]] | None:
        if self.tasks.get_task(task_id) is None:
            return None
        return self.tasks.list_task_events(task_id, limit=limit)

    async def task_create(
        self,
        prompt: str,
        schedule: dict[str, Any],
        *,
        requires_approval: bool,
    ) -> dict[str, Any]:
        if not self.task_engine_active:
            raise RuntimeError("the background task engine is not active")
        task_id = self.tasks.create_task(
            prompt=prompt,
            schedule=schedule,
            runner="agent",
            requires_approval=requires_approval,
        )
        task = self.tasks.get_task(task_id)
        if task is None:
            raise RuntimeError("the created task could not be loaded")
        self._task_engine.wake()
        return {"task_id": task_id, "task": task}

    async def task_approve(self, task_id: str) -> bool:
        approved = self.tasks.approve_task(task_id)
        if approved:
            self._task_engine.wake()
        return approved

    async def task_reject(self, task_id: str) -> bool:
        return self.tasks.reject_task(task_id, "rejected from desktop")

    async def task_pause(self, task_id: str) -> bool:
        task = self.tasks.get_task(task_id)
        if task is None:
            return False
        if task["state"] == "running" and task["schedule"].get("kind") == "once":
            return False
        paused = self.tasks.pause_task(task_id, "paused from desktop")
        if paused:
            self._task_engine.wake()
        return paused

    async def task_resume(self, task_id: str, *, allow_side_effects: bool) -> bool:
        resumed = self.tasks.resume_task(task_id, allow_side_effects=allow_side_effects)
        if resumed:
            self._task_engine.wake()
        return resumed

    async def task_retry(self, task_id: str, *, allow_side_effects: bool) -> bool:
        retried = self.tasks.retry_task(task_id, allow_side_effects=allow_side_effects)
        if retried:
            self._task_engine.wake()
        return retried

    async def task_cancel(self, task_id: str) -> bool:
        cancelled = self.tasks.cancel_task(task_id, "cancelled from desktop")
        if cancelled:
            self._task_engine.wake()
        return cancelled

    # ------------------------------------------------------------------
    async def integration_catalog(self) -> list[dict[str, Any]]:
        return self.integrations.catalog()

    async def integration_connections(self) -> list[dict[str, Any]]:
        return self.integrations.list_connections()

    async def integration_connect(
        self,
        *,
        integration_id: str,
        server_name: str,
        transport: str,
        command: str | None,
        args: list[str],
        url: str | None,
        headers_env: dict[str, str],
        credential_env: str,
        trusted: bool,
        display_name: str | None,
    ) -> dict[str, Any]:
        async with self._configuration_lock:
            if self._executions or self.tasks.list_tasks(state="running", limit=1):
                raise ValueError("integrations cannot change while an execution is active")
            integration = self.integrations.get_integration(integration_id)
            if integration is None or integration["install"] != "mcp":
                raise ValueError("only configurable MCP integrations can be connected here")
            return self.integrations.connect(
                integration_id,
                server_name=server_name,
                transport=transport,  # type: ignore[arg-type]
                command=command,
                args=args,
                url=url,
                headers_env=headers_env,
                credential_env=credential_env,
                trusted=trusted,
                enabled=False,
                display_name=display_name,
            )

    def _integration_server_config(self, connection: dict[str, Any]) -> ServerConfig:
        if connection["transport"] == "stdio":
            env: dict[str, str] = {}
            credential_env = connection["credential_env"]
            if credential_env:
                credential = self._runtime_env.get(credential_env)
                if not credential:
                    raise ValueError(f"Missing credential environment variable {credential_env}")
                env[credential_env] = credential
            return StdioServerConfig(
                command=connection["command"],
                args=connection["args"],
                env=env,
                trusted=connection["trusted"],
                max_retries=0,
            )

        headers: dict[str, str] = {}
        for header, env_name in connection["headers_env"].items():
            value = self._runtime_env.get(env_name)
            if not value:
                raise ValueError(f"Missing credential environment variable {env_name}")
            headers[header] = value
        if connection["credential_env"]:
            raise ValueError("HTTP credentials must use headers_env")
        return HttpServerConfig(
            url=connection["url"],
            headers=headers,
            trusted=connection["trusted"],
            max_retries=0,
        )

    def _enabled_integration_server_configs(self, *, strict: bool) -> dict[str, ServerConfig]:
        servers: dict[str, ServerConfig] = {}
        for connection in self.integrations.list_connections(enabled=True):
            try:
                server_name = connection["server_name"]
                if server_name in servers:
                    raise ValueError(f"duplicate integration server name {server_name!r}")
                servers[server_name] = self._integration_server_config(connection)
            except Exception as exc:
                error = self._integration_error(connection, f"{type(exc).__name__}: {exc}")
                self.integrations.record_health(connection["id"], False, error=error)
                if strict:
                    raise ValueError(error) from exc
        return servers

    def _integration_error(self, connection: dict[str, Any], message: str) -> str:
        env_names = [connection.get("credential_env", "")]
        env_names.extend(connection.get("headers_env", {}).values())
        secrets = [value for name in env_names if name and (value := self._runtime_env.get(name))]
        cleaned, _ = sanitize_text(message, max_chars=500)
        return redact_text(cleaned, extra_secrets=secrets)

    async def _sync_runtime_integrations(self, *, strict: bool = False) -> None:
        configure = getattr(self.chat._runner, "configure_integrations", None)
        connections = self.integrations.list_connections(enabled=True)
        if not callable(configure):
            if strict and connections:
                raise ValueError("the configured agent runner cannot register MCP connections")
            return
        servers = self._enabled_integration_server_configs(strict=strict)
        try:
            await configure(servers)
        except Exception as exc:
            if strict:
                raise
            error = self._integration_error(
                connections[0] if connections else {},
                f"{type(exc).__name__}: {exc}",
            )
            for connection in connections:
                self.integrations.record_health(connection["id"], False, error=error)
            await configure({})

    async def integration_test(self, connection_id: str) -> dict[str, Any]:
        async with self._configuration_lock:
            if self._executions or self.tasks.list_tasks(state="running", limit=1):
                raise ValueError("integrations cannot be tested while an execution is active")
            connection = self.integrations.get_connection(connection_id)
            if connection is None:
                raise ValueError(f"unknown integration connection: {connection_id}")
            manager: MCPManager | None = None
            try:
                config = self._integration_server_config(connection)
                manager = MCPManager({connection["server_name"]: config})
                tools, failures = await asyncio.wait_for(manager.discover_all(), timeout=20)
                if failures:
                    error = self._integration_error(connection, failures[0].message)
                    self.integrations.record_health(connection_id, False, error=error)
                    return {
                        "connection_id": connection_id,
                        "healthy": False,
                        "error": error,
                        "tool_count": 0,
                        "tools": [],
                        "tools_truncated": False,
                    }
                self.integrations.record_health(connection_id, True)
                public_tools = [
                    {
                        "id": tool.id,
                        "name": tool.name[:256],
                        "description": self._integration_error(connection, tool.description)[:500],
                    }
                    for tool in tools[:100]
                ]
                return {
                    "connection_id": connection_id,
                    "healthy": True,
                    "error": None,
                    "tool_count": len(tools),
                    "tools": public_tools,
                    "tools_truncated": len(tools) > len(public_tools),
                }
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                error = self._integration_error(connection, f"{type(exc).__name__}: {exc}")
                self.integrations.record_health(connection_id, False, error=error)
                return {
                    "connection_id": connection_id,
                    "healthy": False,
                    "error": error,
                    "tool_count": 0,
                    "tools": [],
                    "tools_truncated": False,
                }
            finally:
                if manager is not None:
                    await manager.aclose()

    async def set_connection_enabled(self, connection_id: str, enabled: bool) -> bool:
        if not isinstance(enabled, bool):
            raise ValueError("enabled must be a boolean")
        async with self._configuration_lock:
            if self._executions or self.tasks.list_tasks(state="running", limit=1):
                raise ValueError("integrations cannot change while an execution is active")
            connection = self.integrations.get_connection(connection_id)
            if connection is None:
                return False
            previous_enabled = connection["enabled"]
            if previous_enabled == enabled:
                return True
            if enabled and connection["last_health"] != "healthy":
                raise ValueError(
                    "the connection must pass an explicit test before it can be enabled"
                )
            if not self.integrations.set_enabled(connection_id, enabled):
                return False
            try:
                await self._sync_runtime_integrations(strict=enabled)
            except Exception:
                self.integrations.set_enabled(connection_id, previous_enabled)
                await self._sync_runtime_integrations()
                raise
            return True

    async def integration_disconnect(self, connection_id: str) -> bool:
        async with self._configuration_lock:
            if self._executions or self.tasks.list_tasks(state="running", limit=1):
                raise ValueError("integrations cannot change while an execution is active")
            connection = self.integrations.get_connection(connection_id)
            if connection is None:
                return False
            if connection["enabled"]:
                configure = getattr(self.chat._runner, "configure_integrations", None)
                if not callable(configure):
                    raise ValueError(
                        "the configured agent runner cannot unregister MCP connections"
                    )
                await configure({})
            return self.integrations.disconnect(connection_id)

    # ------------------------------------------------------------------
    def shutdown(self) -> None:
        if self._shutting_down:
            return
        self._shutting_down = True
        for task in list(self._executions.values()):
            task.cancel()
        self._close_stores()

    async def aclose(self) -> None:
        if self._stores_closed and self._runner_closed:
            return
        self._shutting_down = True
        tasks = list(self._executions.values())
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        try:
            await self._task_engine.stop()
            self._task_engine_started = False
            if not self._runner_closed:
                close_runner = getattr(self.chat._runner, "aclose", None)
                if callable(close_runner):
                    await close_runner()
                self._runner_closed = True
        finally:
            self._close_stores()

    def _close_stores(self) -> None:
        if self._stores_closed:
            return
        for store in (self.store, self.tasks, self.integrations):
            with suppress(Exception):
                store.close()
        self._stores_closed = True


def _agent_extra_installed() -> bool:
    return all(
        importlib.util.find_spec(package) is not None
        for package in ("langchain", "langchain_openai", "langgraph")
    )


def _utc_now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _is_sha256(value: str) -> bool:
    return len(value) == 64 and all(char in "0123456789abcdef" for char in value)
