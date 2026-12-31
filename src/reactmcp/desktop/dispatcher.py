"""Explicit method dispatch for the desktop sidecar.

Only methods registered here are callable. The dispatcher never evaluates
strings as code and never exposes arbitrary attribute access.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, time
from typing import Any, cast
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from reactmcp.desktop.backend import Backend
from reactmcp.desktop.protocol import (
    Request,
    Response,
    fail,
    ok,
)
from reactmcp.personal.storage import GoalStatus, MemoryKind

Handler = Callable[[dict[str, Any]], Awaitable[Any]]


class MethodNotFound(Exception):
    pass


class InvalidParams(Exception):
    pass


class Dispatcher:
    def __init__(self, backend: Backend) -> None:
        self._backend = backend
        self._handlers: dict[str, Handler] = {}
        self._register_defaults()

    def register(self, method: str, handler: Handler) -> None:
        if method in self._handlers:
            raise ValueError(f"duplicate method: {method}")
        self._handlers[method] = handler

    def _register_defaults(self) -> None:
        self.register("system.hello", self._hello)
        self.register("system.health", self._health)
        self.register("system.shutdown", self._shutdown)
        self.register("chat.send", self._chat_send)
        self.register("chat.cancel", self._chat_cancel)
        self.register("chat.history", self._chat_history)
        self.register("chat.main.get", self._main_conversation)
        self.register("chat.conversations.list", self._conversations_list)
        self.register("chat.conversations.create", self._conversations_create)
        self.register("chat.conversations.rename", self._conversations_rename)
        self.register("chat.conversations.delete", self._conversations_delete)
        self.register("settings.get", self._settings_get)
        self.register("settings.update", self._settings_update)
        self.register("provider.list", self._provider_list)
        self.register("provider.status", self._provider_status)
        self.register("provider.configure", self._provider_configure)
        self.register("provider.credential.set", self._provider_credential_set)
        self.register("provider.credential.delete", self._provider_credential_delete)
        self.register("approval.history", self._approval_history)
        self.register("memory.list", self._memory_list)
        self.register("memory.search", self._memory_search)
        self.register("memory.add", self._memory_add)
        self.register("memory.update", self._memory_update)
        self.register("memory.delete", self._memory_delete)
        self.register("memory.clear", self._memory_clear)
        self.register("goals.list", self._goals_list)
        self.register("goals.get", self._goals_get)
        self.register("goals.create", self._goals_create)
        self.register("goals.update", self._goals_update)
        self.register("goals.link", self._goals_link)
        self.register("goals.delete", self._goals_delete)
        self.register("artifacts.list", self._artifacts_list)
        self.register("artifacts.get", self._artifacts_get)
        self.register("artifacts.create", self._artifacts_create)
        self.register("artifacts.update", self._artifacts_update)
        self.register("artifacts.delete", self._artifacts_delete)
        self.register("task.list", self._task_list)
        self.register("task.get", self._task_get)
        self.register("task.create", self._task_create)
        self.register("task.approve", self._task_approve)
        self.register("task.reject", self._task_reject)
        self.register("task.pause", self._task_pause)
        self.register("task.resume", self._task_resume)
        self.register("task.retry", self._task_retry)
        self.register("task.history", self._task_history)
        self.register("task.cancel", self._task_cancel)
        self.register("approval.respond", self._approval_respond)
        self.register("integrations.catalog", self._integrations_catalog)
        self.register("integrations.connections", self._integrations_connections)
        self.register("integrations.connect", self._integrations_connect)
        self.register("integrations.test", self._integrations_test)
        self.register("integrations.set_enabled", self._integrations_set_enabled)
        self.register("integrations.disconnect", self._integrations_disconnect)

    # ------------------------------------------------------------------
    async def dispatch(self, request: Request) -> Response:
        handler = self._handlers.get(request.method)
        if handler is None:
            return fail(request.id, "METHOD_NOT_FOUND", f"unknown method: {request.method}")
        try:
            result = await handler(request.params)
            return ok(request.id, result)
        except InvalidParams as exc:
            return fail(request.id, "INVALID_PARAMS", str(exc))
        except ValueError as exc:
            return fail(request.id, "INVALID_PARAMS", str(exc))
        except asyncio.CancelledError:
            return fail(request.id, "CANCELLED", "request cancelled")
        except Exception as exc:
            self._backend.log_error(request.method, exc)
            code, message = self._backend.public_error(request.method, exc)
            return fail(
                request.id,
                code,
                message,
                data={"method": request.method},
            )

    # ------------------------------------------------------------------
    @staticmethod
    def _require_str(params: dict[str, Any], name: str) -> str:
        value = params.get(name)
        if not isinstance(value, str) or not value.strip():
            raise InvalidParams(f"{name} must be a non-empty string")
        return value

    @staticmethod
    def _optional_str(params: dict[str, Any], name: str) -> str | None:
        value = params.get(name)
        return value if isinstance(value, str) and value else None

    @staticmethod
    def _optional_int(
        params: dict[str, Any],
        name: str,
        default: int,
        *,
        minimum: int,
        maximum: int,
    ) -> int:
        value = params.get(name, default)
        if not isinstance(value, int) or isinstance(value, bool):
            raise InvalidParams(f"{name} must be an integer")
        if not minimum <= value <= maximum:
            raise InvalidParams(f"{name} must be between {minimum} and {maximum}")
        return value

    async def _hello(self, params: dict[str, Any]) -> dict[str, Any]:
        return {
            "protocol_version": 1,
            "backend_version": self._backend.version,
            "capabilities": {
                "streaming": self._backend.streaming,
                "tasks": self._backend.task_engine_active,
                "integrations": False,
                "cancellation": True,
            },
            "message": "Mellumi desktop sidecar ready",
        }

    async def _health(self, params: dict[str, Any]) -> dict[str, Any]:
        return await self._backend.health()

    async def _shutdown(self, params: dict[str, Any]) -> dict[str, bool]:
        self._backend.request_shutdown()
        return {"shutdown": True}

    async def _chat_send(self, params: dict[str, Any]) -> dict[str, Any]:
        text = self._require_str(params, "text")
        conversation_id = self._optional_str(params, "conversation_id")
        include_memory = params.get("include_memory")
        if "include_memory" in params and not isinstance(include_memory, bool):
            raise InvalidParams("include_memory must be a boolean")
        execution_id = self._optional_str(params, "execution_id") or self._backend.new_id()
        result = await self._backend.chat_send(
            text,
            conversation_id=conversation_id,
            include_memory=include_memory,
            execution_id=execution_id,
        )
        return result

    async def _chat_cancel(self, params: dict[str, Any]) -> dict[str, Any]:
        execution_id = self._require_str(params, "execution_id")
        cancelled = await self._backend.cancel_execution(execution_id)
        return {"execution_id": execution_id, "cancelled": cancelled}

    async def _chat_history(self, params: dict[str, Any]) -> dict[str, Any]:
        conversation_id = self._require_str(params, "conversation_id")
        limit = self._optional_int(params, "limit", 100, minimum=1, maximum=1000)
        messages = await self._backend.chat_history(conversation_id, limit=limit)
        return {"conversation_id": conversation_id, "messages": messages}

    async def _main_conversation(self, params: dict[str, Any]) -> dict[str, Any]:
        return {"conversation": await self._backend.main_conversation()}

    async def _conversations_list(self, params: dict[str, Any]) -> dict[str, Any]:
        limit = self._optional_int(params, "limit", 50, minimum=1, maximum=200)
        return {"conversations": await self._backend.conversations(limit=limit)}

    async def _conversations_create(self, params: dict[str, Any]) -> dict[str, Any]:
        supplied_title = params.get("title")
        if supplied_title is None:
            title = "New conversation"
        elif not isinstance(supplied_title, str) or not supplied_title.strip():
            raise InvalidParams("title must be a non-empty string")
        else:
            title = supplied_title.strip()
        if len(title) > 160:
            raise InvalidParams("title must be at most 160 characters")
        conversation = await self._backend.create_conversation(title)
        return {"conversation_id": conversation["id"], "conversation": conversation}

    async def _conversations_rename(self, params: dict[str, Any]) -> dict[str, Any]:
        conversation_id = self._require_str(params, "conversation_id")
        title = self._require_str(params, "title")
        if len(title.strip()) > 160:
            raise InvalidParams("title must be at most 160 characters")
        renamed = await self._backend.rename_conversation(conversation_id, title)
        if not renamed:
            raise InvalidParams("unknown conversation")
        return {
            "conversation_id": conversation_id,
            "title": title.strip(),
            "renamed": True,
        }

    async def _conversations_delete(self, params: dict[str, Any]) -> dict[str, Any]:
        conversation_id = self._require_str(params, "conversation_id")
        deleted = await self._backend.delete_conversation(conversation_id)
        return {"conversation_id": conversation_id, "deleted": deleted}

    async def _settings_get(self, params: dict[str, Any]) -> dict[str, Any]:
        return await self._backend.settings_get()

    async def _settings_update(self, params: dict[str, Any]) -> dict[str, Any]:
        assistant_name = params.get("assistant_name")
        if assistant_name is not None and not isinstance(assistant_name, str):
            raise InvalidParams("assistant_name must be a string")
        onboarding_complete = params.get("onboarding_complete")
        if onboarding_complete is not None and not isinstance(onboarding_complete, bool):
            raise InvalidParams("onboarding_complete must be a boolean")
        include_memory = params.get("include_memory")
        if include_memory is not None and not isinstance(include_memory, bool):
            raise InvalidParams("include_memory must be a boolean")
        settings = await self._backend.settings_update(
            history_limit=params.get("history_limit"),
            memory_limit=params.get("memory_limit"),
            assistant_name=assistant_name,
            onboarding_complete=onboarding_complete,
            include_memory=include_memory,
        )
        return {"settings": settings}

    async def _provider_list(self, params: dict[str, Any]) -> dict[str, Any]:
        return await self._backend.provider_list()

    async def _provider_status(self, params: dict[str, Any]) -> dict[str, Any]:
        return await self._backend.provider_status()

    async def _provider_configure(self, params: dict[str, Any]) -> dict[str, Any]:
        provider = self._require_str(params, "provider").strip()
        model = self._require_str(params, "model").strip()
        base_url = params.get("base_url")
        if base_url is not None and not isinstance(base_url, str):
            raise InvalidParams("base_url must be a string or null")
        max_usd = params.get("max_usd")
        if not isinstance(max_usd, (int, float)) or isinstance(max_usd, bool):
            raise InvalidParams("max_usd must be a number")
        return await self._backend.provider_configure(
            provider=provider,
            model=model,
            base_url=base_url,
            max_usd=max_usd,
        )

    async def _provider_credential_set(self, params: dict[str, Any]) -> dict[str, Any]:
        secret = params.get("secret")
        if not isinstance(secret, str) or not secret.strip():
            raise InvalidParams("secret must be a non-empty string")
        if len(secret) > 16_384:
            raise InvalidParams("secret is too long")
        return await self._backend.provider_credential_set(secret)

    async def _provider_credential_delete(self, params: dict[str, Any]) -> dict[str, Any]:
        return await self._backend.provider_credential_delete()

    async def _approval_history(self, params: dict[str, Any]) -> dict[str, Any]:
        limit = self._optional_int(params, "limit", 20, minimum=1, maximum=20)
        return {"approvals": await self._backend.approval_history(limit=limit)}

    @staticmethod
    def _memory_kind(params: dict[str, Any]) -> MemoryKind | None:
        kind = params.get("kind")
        allowed: set[str] = {"fact", "preference", "episode", "procedure", "prospective"}
        if kind is None:
            return None
        if not isinstance(kind, str) or kind not in allowed:
            raise InvalidParams("kind must be a supported memory kind")
        return cast(MemoryKind, kind)

    @staticmethod
    def _memory_text(params: dict[str, Any], name: str, maximum: int) -> str:
        value = params.get(name)
        if not isinstance(value, str) or len(value) > maximum:
            raise InvalidParams(f"{name} must be a string of at most {maximum} characters")
        return value

    async def _memory_list(self, params: dict[str, Any]) -> dict[str, Any]:
        limit = self._optional_int(params, "limit", 20, minimum=1, maximum=20)
        return {
            "memories": await self._backend.memory_list(kind=self._memory_kind(params), limit=limit)
        }

    async def _memory_search(self, params: dict[str, Any]) -> dict[str, Any]:
        query = self._require_str(params, "query").strip()
        if len(query) > 256:
            raise InvalidParams("query must be at most 256 characters")
        limit = self._optional_int(params, "limit", 20, minimum=1, maximum=20)
        return {
            "memories": await self._backend.memory_search(
                query, kind=self._memory_kind(params), limit=limit
            )
        }

    async def _memory_add(self, params: dict[str, Any]) -> dict[str, Any]:
        kind = self._memory_kind(params)
        if kind is None:
            raise InvalidParams("kind is required")
        content = self._memory_text(params, "content", 32_768)
        context = params.get("context", "")
        if not isinstance(context, str) or len(context) > 2_048:
            raise InvalidParams("context must be a string of at most 2048 characters")
        memory_id = await self._backend.memory_add(kind=kind, content=content, context=context)
        return {"memory_id": memory_id, "created": True}

    async def _memory_update(self, params: dict[str, Any]) -> dict[str, Any]:
        memory_id = self._require_str(params, "memory_id")
        changes: dict[str, str] = {}
        if "kind" in params:
            kind = self._memory_kind(params)
            if kind is None:
                raise InvalidParams("kind must be a supported memory kind")
            changes["kind"] = kind
        for field in ("content", "context"):
            if field in params:
                maximum = 32_768 if field == "content" else 2_048
                changes[field] = self._memory_text(params, field, maximum)
        if not changes:
            raise InvalidParams("at least one memory field must be provided")
        updated = await self._backend.memory_update(memory_id, changes=changes)
        return {"memory_id": memory_id, "updated": updated}

    async def _memory_delete(self, params: dict[str, Any]) -> dict[str, Any]:
        memory_id = self._require_str(params, "memory_id")
        deleted = await self._backend.memory_delete(memory_id)
        return {"memory_id": memory_id, "deleted": deleted}

    async def _memory_clear(self, params: dict[str, Any]) -> dict[str, Any]:
        return {"deleted_count": await self._backend.memory_clear()}

    async def _goals_list(self, params: dict[str, Any]) -> dict[str, Any]:
        raw_status = params.get("status")
        if raw_status is not None and (
            not isinstance(raw_status, str)
            or raw_status not in {"active", "paused", "completed", "archived"}
        ):
            raise InvalidParams("status must be active, paused, completed, or archived")
        limit = self._optional_int(params, "limit", 100, minimum=1, maximum=500)
        return {
            "goals": await self._backend.goals_list(
                status=cast(GoalStatus | None, raw_status),
                limit=limit,
            )
        }

    async def _goals_get(self, params: dict[str, Any]) -> dict[str, Any]:
        goal_id = self._require_str(params, "goal_id")
        return {"goal": await self._backend.goals_get(goal_id)}

    async def _goals_create(self, params: dict[str, Any]) -> dict[str, Any]:
        title = self._require_str(params, "title")
        description = params.get("description", "")
        target_at = params.get("target_at")
        if not isinstance(description, str):
            raise InvalidParams("description must be a string")
        if target_at is not None and not isinstance(target_at, str):
            raise InvalidParams("target_at must be an ISO timestamp")
        return {
            "goal": await self._backend.goals_create(
                title=title,
                description=description,
                target_at=target_at,
            )
        }

    async def _goals_update(self, params: dict[str, Any]) -> dict[str, Any]:
        goal_id = self._require_str(params, "goal_id")
        changes: dict[str, Any] = {}
        for field in ("title", "description", "status"):
            if field not in params:
                continue
            value = params[field]
            if not isinstance(value, str):
                raise InvalidParams(f"{field} must be a string")
            changes[field] = value
        if "target_at" in params:
            target_at = params["target_at"]
            if target_at is not None and not isinstance(target_at, str):
                raise InvalidParams("target_at must be an ISO timestamp or null")
            changes["target_at"] = target_at or ""
        if not changes:
            raise InvalidParams("at least one goal field must be updated")
        updated = await self._backend.goals_update(goal_id, changes=changes)
        if not updated:
            raise InvalidParams("unknown goal")
        goal = await self._backend.goals_get(goal_id)
        if goal is None:
            raise InvalidParams("unknown goal")
        return {"goal": goal}

    async def _goals_link(self, params: dict[str, Any]) -> dict[str, Any]:
        goal_id = self._require_str(params, "goal_id")
        entity_type = self._require_str(params, "entity_type")
        entity_id = self._require_str(params, "entity_id")
        linked = await self._backend.goals_link(goal_id, entity_type, entity_id)
        return {
            "goal_id": goal_id,
            "entity_type": entity_type,
            "entity_id": entity_id,
            "linked": linked,
        }

    async def _goals_delete(self, params: dict[str, Any]) -> dict[str, Any]:
        goal_id = self._require_str(params, "goal_id")
        return {"goal_id": goal_id, "deleted": await self._backend.goals_delete(goal_id)}

    async def _artifacts_list(self, params: dict[str, Any]) -> dict[str, Any]:
        limit = self._optional_int(params, "limit", 100, minimum=1, maximum=200)
        return {"artifacts": await self._backend.artifacts_list(limit=limit)}

    async def _artifacts_get(self, params: dict[str, Any]) -> dict[str, Any]:
        artifact_id = self._require_str(params, "artifact_id")
        if len(artifact_id) > 128:
            raise InvalidParams("artifact_id must be at most 128 characters")
        artifact = await self._backend.artifacts_get(artifact_id)
        if artifact is None:
            raise InvalidParams("unknown artifact")
        return {"artifact": artifact}

    @staticmethod
    def _artifact_content(params: dict[str, Any], name: str) -> str:
        value = params.get(name)
        if not isinstance(value, str) or not value.strip() or "\0" in value:
            raise InvalidParams(f"{name} must be non-empty text without NUL characters")
        try:
            content_bytes = value.encode("utf-8")
        except UnicodeEncodeError as exc:
            raise InvalidParams(f"{name} must be valid UTF-8 text") from exc
        if len(content_bytes) > 512_000:
            raise InvalidParams(f"{name} must be at most 512000 UTF-8 bytes")
        return value

    async def _artifacts_create(self, params: dict[str, Any]) -> dict[str, Any]:
        title = self._require_str(params, "title")
        if len(title.strip()) > 160:
            raise InvalidParams("title must be at most 160 characters")
        content = self._artifact_content(params, "content")
        return {"artifact": await self._backend.artifacts_create(title=title, content=content)}

    async def _artifacts_update(self, params: dict[str, Any]) -> dict[str, Any]:
        artifact_id = self._require_str(params, "artifact_id")
        if len(artifact_id) > 128:
            raise InvalidParams("artifact_id must be at most 128 characters")
        changes: dict[str, str] = {}
        if "title" in params:
            title = self._require_str(params, "title")
            if len(title.strip()) > 160:
                raise InvalidParams("title must be at most 160 characters")
            changes["title"] = title
        if "content" in params:
            changes["content"] = self._artifact_content(params, "content")
        if not changes:
            raise InvalidParams("at least one artifact field must be updated")
        artifact = await self._backend.artifacts_update(artifact_id, changes=changes)
        if artifact is None:
            raise InvalidParams("unknown artifact")
        return {"artifact": artifact}

    async def _artifacts_delete(self, params: dict[str, Any]) -> dict[str, Any]:
        artifact_id = self._require_str(params, "artifact_id")
        if len(artifact_id) > 128:
            raise InvalidParams("artifact_id must be at most 128 characters")
        return {
            "artifact_id": artifact_id,
            "deleted": await self._backend.artifacts_delete(artifact_id),
        }

    async def _task_list(self, params: dict[str, Any]) -> dict[str, Any]:
        limit = self._optional_int(params, "limit", 50, minimum=1, maximum=200)
        return {"tasks": await self._backend.task_list(limit=limit)}

    async def _task_get(self, params: dict[str, Any]) -> dict[str, Any]:
        task_id = self._require_str(params, "task_id")
        task = await self._backend.task_get(task_id)
        if task is None:
            raise InvalidParams(f"unknown task: {task_id}")
        return {"task": task}

    @staticmethod
    def _task_timestamp(value: Any, name: str) -> str:
        if not isinstance(value, str) or not value:
            raise InvalidParams(f"{name} must be a timezone-aware ISO timestamp")
        try:
            parsed = datetime.fromisoformat(value)
        except ValueError as exc:
            raise InvalidParams(f"{name} must be a timezone-aware ISO timestamp") from exc
        if parsed.utcoffset() is None:
            raise InvalidParams(f"{name} must include a timezone")
        return parsed.astimezone(UTC).isoformat()

    @classmethod
    def _task_schedule(cls, params: dict[str, Any]) -> dict[str, Any]:
        value = params.get("schedule")
        if not isinstance(value, dict):
            raise InvalidParams("schedule must be an object")
        kind = value.get("kind")
        required: set[str]
        allowed: set[str]
        if kind == "once":
            required, allowed = {"kind", "at"}, {"kind", "at"}
        elif kind == "interval":
            required, allowed = (
                {"kind", "anchor", "interval_seconds"},
                {"kind", "anchor", "interval_seconds", "until"},
            )
        elif kind == "daily":
            required, allowed = {"kind", "at"}, {"kind", "at", "timezone", "until"}
        elif kind == "weekly":
            required, allowed = (
                {"kind", "at", "weekday"},
                {"kind", "at", "weekday", "timezone", "until"},
            )
        else:
            raise InvalidParams("schedule kind must be once, interval, daily, or weekly")

        missing = required - set(value)
        extra = set(value) - allowed
        if missing:
            raise InvalidParams(f"schedule is missing: {', '.join(sorted(missing))}")
        if extra:
            raise InvalidParams(f"schedule contains unsupported fields: {', '.join(sorted(extra))}")

        schedule: dict[str, Any] = {"kind": kind}
        if kind == "once":
            schedule["at"] = cls._task_timestamp(value["at"], "schedule.at")
        elif kind == "interval":
            interval = value["interval_seconds"]
            if (
                not isinstance(interval, int)
                or isinstance(interval, bool)
                or not 1 <= interval <= 31_536_000
            ):
                raise InvalidParams("schedule.interval_seconds must be between 1 and 31536000")
            schedule["anchor"] = cls._task_timestamp(value["anchor"], "schedule.anchor")
            schedule["interval_seconds"] = interval
        else:
            raw_time = value["at"]
            if not isinstance(raw_time, str):
                raise InvalidParams("schedule.at must be a local time")
            try:
                parsed_time = time.fromisoformat(raw_time)
            except ValueError as exc:
                raise InvalidParams("schedule.at must be a local time") from exc
            if parsed_time.tzinfo is not None:
                raise InvalidParams("schedule.at must not include a timezone")
            schedule["at"] = parsed_time.isoformat()
            timezone = value.get("timezone", "UTC")
            if not isinstance(timezone, str) or not timezone:
                raise InvalidParams("schedule.timezone must be a valid time zone")
            try:
                ZoneInfo(timezone)
            except ZoneInfoNotFoundError as exc:
                raise InvalidParams("schedule.timezone must be a valid time zone") from exc
            schedule["timezone"] = timezone
            if kind == "weekly":
                weekday = value["weekday"]
                if (
                    not isinstance(weekday, int)
                    or isinstance(weekday, bool)
                    or not 0 <= weekday <= 6
                ):
                    raise InvalidParams("schedule.weekday must be between 0 and 6")
                schedule["weekday"] = weekday

        if "until" in value:
            schedule["until"] = cls._task_timestamp(value["until"], "schedule.until")
        return schedule

    async def _task_create(self, params: dict[str, Any]) -> dict[str, Any]:
        prompt = self._require_str(params, "prompt")
        if len(prompt) > 32_768:
            raise InvalidParams("prompt must be at most 32768 characters")
        requires_approval = params.get("requires_approval", False)
        if not isinstance(requires_approval, bool):
            raise InvalidParams("requires_approval must be a boolean")
        return await self._backend.task_create(
            prompt,
            self._task_schedule(params),
            requires_approval=requires_approval,
        )

    async def _task_approve(self, params: dict[str, Any]) -> dict[str, Any]:
        task_id = self._require_str(params, "task_id")
        approved = await self._backend.task_approve(task_id)
        if not approved:
            raise InvalidParams("task is not waiting for approval")
        return {"task_id": task_id, "approved": True}

    async def _task_reject(self, params: dict[str, Any]) -> dict[str, Any]:
        task_id = self._require_str(params, "task_id")
        rejected = await self._backend.task_reject(task_id)
        if not rejected:
            raise InvalidParams("task is not waiting for approval")
        return {"task_id": task_id, "rejected": True}

    async def _task_pause(self, params: dict[str, Any]) -> dict[str, Any]:
        task_id = self._require_str(params, "task_id")
        paused = await self._backend.task_pause(task_id)
        if not paused:
            raise InvalidParams("task is not pending or running")
        return {"task_id": task_id, "paused": True}

    async def _task_resume(self, params: dict[str, Any]) -> dict[str, Any]:
        task_id = self._require_str(params, "task_id")
        allow_side_effects = params.get("allow_side_effects", False)
        if not isinstance(allow_side_effects, bool):
            raise InvalidParams("allow_side_effects must be a boolean")
        resumed = await self._backend.task_resume(
            task_id,
            allow_side_effects=allow_side_effects,
        )
        if not resumed:
            raise InvalidParams("task is not paused or interrupted")
        return {"task_id": task_id, "resumed": True}

    async def _task_retry(self, params: dict[str, Any]) -> dict[str, Any]:
        task_id = self._require_str(params, "task_id")
        allow_side_effects = params.get("allow_side_effects", False)
        if not isinstance(allow_side_effects, bool):
            raise InvalidParams("allow_side_effects must be a boolean")
        retried = await self._backend.task_retry(
            task_id,
            allow_side_effects=allow_side_effects,
        )
        if not retried:
            raise InvalidParams("task is not failed")
        return {"task_id": task_id, "retried": True}

    async def _task_history(self, params: dict[str, Any]) -> dict[str, Any]:
        task_id = self._require_str(params, "task_id")
        limit = self._optional_int(params, "limit", 50, minimum=1, maximum=100)
        events = await self._backend.task_history(task_id, limit=limit)
        if events is None:
            raise InvalidParams(f"unknown task: {task_id}")
        return {"task_id": task_id, "events": events}

    async def _task_cancel(self, params: dict[str, Any]) -> dict[str, Any]:
        task_id = self._require_str(params, "task_id")
        cancelled = await self._backend.task_cancel(task_id)
        return {"task_id": task_id, "cancelled": cancelled}

    async def _approval_respond(self, params: dict[str, Any]) -> dict[str, Any]:
        return self._backend.approve(params)

    async def _integrations_catalog(self, params: dict[str, Any]) -> dict[str, Any]:
        return {"integrations": await self._backend.integration_catalog()}

    async def _integrations_connections(self, params: dict[str, Any]) -> dict[str, Any]:
        return {"connections": await self._backend.integration_connections()}

    async def _integrations_connect(self, params: dict[str, Any]) -> dict[str, Any]:
        integration_id = self._require_str(params, "integration_id")
        server_name = self._require_str(params, "server_name")
        transport = params.get("transport", "stdio")
        if not isinstance(transport, str) or transport not in {"stdio", "streamable_http"}:
            raise InvalidParams("transport must be stdio or streamable_http")
        command = params.get("command")
        url = params.get("url")
        credential_env = params.get("credential_env", "")
        display_name = params.get("display_name")
        for name, value in (
            ("command", command),
            ("url", url),
            ("credential_env", credential_env),
            ("display_name", display_name),
        ):
            if value is not None and not isinstance(value, str):
                raise InvalidParams(f"{name} must be a string")
        args = params.get("args", [])
        if (
            not isinstance(args, list)
            or any(not isinstance(value, str) for value in args)
            or len(args) > 64
        ):
            raise InvalidParams("args must be an array of at most 64 strings")
        headers_env = params.get("headers_env", {})
        if not isinstance(headers_env, dict) or any(
            not isinstance(header, str) or not isinstance(name, str)
            for header, name in headers_env.items()
        ):
            raise InvalidParams("headers_env must map header names to environment names")
        trusted = params.get("trusted", False)
        if not isinstance(trusted, bool):
            raise InvalidParams("trusted must be a boolean")
        connection = await self._backend.integration_connect(
            integration_id=integration_id,
            server_name=server_name,
            transport=transport,
            command=command,
            args=args,
            url=url,
            headers_env=headers_env,
            credential_env=credential_env,
            trusted=trusted,
            display_name=display_name,
        )
        return {"connection": connection}

    async def _integrations_test(self, params: dict[str, Any]) -> dict[str, Any]:
        connection_id = self._require_str(params, "connection_id")
        return await self._backend.integration_test(connection_id)

    async def _integrations_set_enabled(self, params: dict[str, Any]) -> dict[str, Any]:
        connection_id = self._require_str(params, "connection_id")
        enabled = params.get("enabled")
        if not isinstance(enabled, bool):
            raise InvalidParams("enabled must be a boolean")
        updated = await self._backend.set_connection_enabled(connection_id, enabled)
        return {"connection_id": connection_id, "enabled": updated}

    async def _integrations_disconnect(self, params: dict[str, Any]) -> dict[str, Any]:
        connection_id = self._require_str(params, "connection_id")
        disconnected = await self._backend.integration_disconnect(connection_id)
        return {"connection_id": connection_id, "disconnected": disconnected}
