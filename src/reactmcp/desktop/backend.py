"""Concrete backend operations behind the desktop JSON-RPC methods."""

from __future__ import annotations

import asyncio
import importlib.util
import os
import platform
import sys
import uuid
from collections.abc import Callable, MutableMapping
from contextlib import suppress
from pathlib import Path
from typing import Any

from reactmcp.core.config import load_config
from reactmcp.desktop.credentials import CredentialStoreUnavailable, CredentialVault
from reactmcp.desktop.protocol import BACKEND_VERSION, event
from reactmcp.personal import (
    AgentTurnRunner,
    ChatService,
    IntegrationStore,
    PersonalStore,
    TaskEngine,
    TaskStore,
)
from reactmcp.personal.assistant import AgentTurnError
from reactmcp.personal.sessions import TurnRunner
from reactmcp.personal.storage import default_db_path

Emitter = Callable[[object], None]


class Backend:
    def request_shutdown(self) -> None:
        self.shutdown()

    def approve(self, params: dict[str, Any]) -> dict[str, bool]:
        raise ValueError("No approval pending")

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
        self._load_env_file = load_env_file
        self._credential_vault = CredentialVault()
        self._credential_store_available = False
        self._vault_env_names: set[str] = set()
        self._credential_original_env: dict[str, str | None] = {}
        self._load_os_credentials()
        self._executions: dict[str, asyncio.Task[Any]] = {}
        self._shutting_down = False
        self._stores_closed = False
        self._runner_closed = False

        self.store = PersonalStore(self.db_path)
        self.store.interrupt_in_progress_turns()
        preferences = self.store.get_app_settings()
        self._history_limit = self._bounded_setting(
            preferences.get("history_limit"), default=8, minimum=1, maximum=100
        )
        self._memory_limit = self._bounded_setting(
            preferences.get("memory_limit"), default=5, minimum=0, maximum=50
        )
        self.tasks = TaskStore(self.db_path)
        self.integrations = IntegrationStore(self.db_path)
        self.chat = ChatService(
            self.store,
            runner
            or AgentTurnRunner(
                self.config_path,
                env=self._env,
                load_env_file=self._load_env_file,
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

    @property
    def task_engine_active(self) -> bool:
        return self._task_engine_started and not self._shutting_down

    async def start(self) -> None:
        if self._shutting_down:
            raise RuntimeError("backend is shutting down")
        if self._task_engine_started:
            return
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
                        "ReActor could not access a recommended operating-system credential store.",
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
        include_memory: bool,
        execution_id: str,
    ) -> dict[str, Any]:
        task = asyncio.current_task()
        if not task or execution_id in self._executions:
            raise ValueError("Execution ID already active")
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

            self._emit_event(
                "chat.started",
                {"execution_id": execution_id, "conversation_id": conversation_id},
                correlation_id=execution_id,
            )
            result = await self.chat.send(
                conversation_id,
                text,
                include_memory=include_memory,
                execution_id=execution_id,
                on_delta=emit_delta if self.streaming else None,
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
            "streaming_supported": self.streaming,
            "active_executions": len(self._executions),
        }

    async def settings_update(
        self,
        *,
        history_limit: int | None,
        memory_limit: int | None,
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
        updates: dict[str, int] = {}
        if history_limit is not None:
            updates["history_limit"] = history_limit
        if memory_limit is not None:
            updates["memory_limit"] = memory_limit
        self.store.update_app_settings(updates)
        if history_limit is not None:
            self._history_limit = history_limit
            self.chat._history_limit = history_limit
        if memory_limit is not None:
            self._memory_limit = memory_limit
            self.chat._memory_limit = memory_limit
        return await self.settings_get()

    # ------------------------------------------------------------------
    def _load_config(self) -> Any | None:
        if not self.config_path:
            return None
        path = Path(self.config_path)
        if not path.exists():
            return None
        return load_config(
            self.config_path,
            env=self._env,
            load_env_file=self._load_env_file,
        )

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
            }
        model = config.models.get(config.default_model)
        if model is None:
            return {
                "configured": False,
                "reason": "default model missing",
                "streaming": False,
                "credential_store_available": self._credential_store_available,
            }
        env_name = model.resolved_api_key_env
        env = os.environ if self._env is None else self._env
        has_key = bool(env_name and env.get(env_name))
        return {
            "configured": True,
            "default_model": config.default_model,
            "provider": model.provider.value,
            "model": model.model,
            "api_key_env": env_name,
            "has_api_key": has_key,
            "base_url": model.resolved_base_url,
            "agent_runtime_available": _agent_extra_installed(),
            "streaming": self.streaming and model.capabilities.streaming,
            "credential_store_available": self._credential_store_available,
            "credential_in_vault": bool(env_name and env_name in self._vault_env_names),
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

    async def set_connection_enabled(self, connection_id: str, enabled: bool) -> bool:
        return self.integrations.set_enabled(connection_id, enabled)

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
