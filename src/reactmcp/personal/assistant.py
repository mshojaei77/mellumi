"""Adapter from ChatService to the existing ReActMCP agent runtime."""

from __future__ import annotations

import importlib.util
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any
from uuid import UUID

from langchain_core.outputs import ChatGenerationChunk, GenerationChunk

from reactmcp.core.config import (
    DEFAULT_CONFIG_FILENAMES,
    ModelProvider,
    ModelSettings,
    ReActMCPConfig,
    ServerConfig,
)
from reactmcp.personal.sessions import TurnRunner


class AgentTurnError(RuntimeError):
    """A safe, user-facing failure from the configured agent/model run."""

    def __init__(self, category: str, message: str) -> None:
        super().__init__(message)
        self.category = category
        self.public_message = message


def _failure_category(error: object) -> str:
    error_text = str(error).strip()
    type_name = error_text.partition(":")[0].strip()
    if error_text.casefold().startswith("run timed out after "):
        return "timeout"
    if type_name in {"APIConnectionError", "ConnectError", "ConnectionError"}:
        return "connection"
    if type_name in {
        "AuthenticationError",
        "PermissionDeniedError",
        "APIKeyError",
        "MissingCredentialError",
    }:
        return "credential"
    if type_name == "RateLimitError":
        return "rate_limit"
    if type_name in {"APITimeoutError", "TimeoutError", "ReadTimeout"}:
        return "timeout"
    if type_name in {"BadRequestError", "NotFoundError", "NotImplementedError"}:
        return "model"
    if type_name == "BudgetExceededError":
        return "budget"
    if type_name in {"ModelCallLimitExceededError", "ToolCallLimitExceededError"}:
        return "limit"
    return "provider"


def _failure_message(category: str) -> str:
    return {
        "connection": (
            "Could not connect to the configured model provider. "
            "Check the endpoint and network connection."
        ),
        "credential": (
            "The configured provider rejected its credential. "
            "Check the credential reference in your local configuration."
        ),
        "rate_limit": "The configured model provider is rate-limiting requests. Try again later.",
        "timeout": "The request timed out. Try again if appropriate.",
        "model": (
            "The configured model or request is unavailable. Check the model name and capabilities."
        ),
        "budget": "The request reached its configured spending limit.",
        "limit": "The agent reached its configured execution limit.",
    }.get(
        category,
        "The configured model request failed. Check the provider configuration and try again.",
    )


def _public_text(token: str, chunk: Any) -> str:
    message = getattr(chunk, "message", None)
    if message is None:
        return ""
    if getattr(message, "tool_call_chunks", None):
        return ""
    content = getattr(message, "content", None)
    if isinstance(content, str):
        return content
    if not isinstance(content, list):
        return ""
    pieces: list[str] = []
    for block in content:
        if isinstance(block, str):
            pieces.append(block)
        elif (
            isinstance(block, dict)
            and block.get("type") in {"text", "output_text"}
            and isinstance(block.get("text"), str)
        ):
            pieces.append(block["text"])
    return "".join(pieces)


def apply_provider_profile(
    config: ReActMCPConfig | None, profile: Mapping[str, Any]
) -> ReActMCPConfig:
    provider_name = str(profile["provider"])
    provider = (
        ModelProvider.CUSTOM if provider_name == "compatible" else ModelProvider(provider_name)
    )
    key_env = (
        "AI_API_KEY"
        if provider in {ModelProvider.CUSTOM, ModelProvider.OPENAI, ModelProvider.OPENROUTER}
        else None
    )
    if config is None:
        configured = ReActMCPConfig(
            models={
                "default": ModelSettings(
                    provider=provider,
                    model=str(profile["model"]),
                    base_url=profile.get("base_url"),
                    api_key_env=key_env,
                )
            }
        )
        return configured
    configured = config.model_copy(deep=True)
    previous_model = configured.models[configured.default_model]
    model_data = previous_model.model_dump()
    model_data.update(
        {
            "provider": provider,
            "model": str(profile["model"]),
            "base_url": profile.get("base_url"),
            "api_key_env": key_env,
        }
    )
    model_settings = ModelSettings.model_validate(model_data)
    configured.models[configured.default_model] = model_settings
    return configured


class AgentTurnRunner(TurnRunner):
    """Run each turn through the existing LangGraph/ReAct runtime.

    The rendered context (history + memories) is prepended to the user goal so
    the agent has prior turns and personal context. The runtime itself owns
    model selection, tool discovery, permissions, budget and tracing.
    """

    def __init__(
        self,
        config_path: str | None = None,
        *,
        profile: str | None = None,
        max_usd: float | None = None,
        env: Mapping[str, str] | None = None,
        load_env_file: bool = True,
        provider_profile: Mapping[str, Any] | None = None,
        integration_servers: Mapping[str, ServerConfig] | None = None,
    ) -> None:
        self._config_path = config_path
        self._profile = profile
        self._max_usd = max_usd
        self._env = env
        self._load_env_file = load_env_file
        self._config: Any | None = None
        self._runtime: Any | None = None
        self._provider_profile = dict(provider_profile) if provider_profile is not None else None
        self._integration_servers = dict(integration_servers or {})

    @property
    def supports_streaming(self) -> bool:
        return all(
            importlib.util.find_spec(package) is not None
            for package in ("langchain", "langchain_openai", "langgraph")
        )

    def _ensure_runtime(self) -> Any:
        if self._runtime is None:
            from reactmcp.agents.runtime import AgentRuntime

            config = self._load_runtime_config()
            if config is None:
                raise RuntimeError("model configuration is not available")
            config = self._with_integration_servers(config, self._integration_servers)
            self._config = config
            self._runtime = AgentRuntime(self._config, env=self._env)
        return self._runtime

    def _load_runtime_config(self) -> ReActMCPConfig | None:
        from reactmcp.core.config import load_config

        config_path = self._config_path
        config_is_missing = (
            not Path(config_path).is_file()
            if config_path is not None
            else not any(Path.cwd().joinpath(name).is_file() for name in DEFAULT_CONFIG_FILENAMES)
        )
        config = (
            None
            if config_is_missing and self._provider_profile is not None
            else load_config(
                config_path,
                env=self._env,
                load_env_file=self._load_env_file,
            )
        )
        if self._provider_profile is not None:
            config = apply_provider_profile(config, self._provider_profile)
        return config

    @staticmethod
    def _with_integration_servers(
        config: ReActMCPConfig,
        servers: Mapping[str, ServerConfig],
    ) -> ReActMCPConfig:
        if not servers:
            return config
        overlaps = set(config.servers) & set(servers)
        if overlaps:
            names = ", ".join(sorted(overlaps))
            raise ValueError(f"integration server names conflict with config: {names}")
        data = config.model_dump(mode="python")
        data["servers"] = {**config.servers, **servers}
        configured = ReActMCPConfig.model_validate(data)
        configured.config_path = config.config_path
        return configured

    async def configure_provider_profile(
        self, profile: Mapping[str, Any] | None, *, max_usd: float
    ) -> None:
        """Replace the idle app runtime's provider configuration."""
        runtime = self._runtime
        if runtime is not None:
            close = getattr(runtime, "aclose", None)
            if callable(close):
                await close()
        self._runtime = None
        self._config = None
        self._provider_profile = dict(profile) if profile is not None else None
        self._max_usd = max_usd

    async def configure_integrations(self, servers: Mapping[str, ServerConfig]) -> None:
        """Replace the idle app runtime's saved MCP connection set."""
        new_servers = dict(servers)
        if new_servers == self._integration_servers:
            return
        base_config = self._load_runtime_config()
        if base_config is not None:
            self._with_integration_servers(base_config, new_servers)
        runtime = self._runtime
        if runtime is not None:
            close = getattr(runtime, "aclose", None)
            if callable(close):
                await close()
        self._runtime = None
        self._config = None
        self._integration_servers = new_servers

    async def run(
        self,
        goal: str,
        history: list[dict[str, Any]],
        context: str,
    ) -> str:
        return await self._run(goal, history, context)

    async def run_with_approval(
        self,
        goal: str,
        history: list[dict[str, Any]],
        context: str,
        *,
        execution_id: str,
        approval_handler: Any,
    ) -> str:
        return await self._run(
            goal,
            history,
            context,
            run_id=execution_id,
            approval_handler=approval_handler,
        )

    async def run_stream(
        self,
        goal: str,
        history: list[dict[str, Any]],
        context: str,
        *,
        on_delta: Callable[[str], None],
    ) -> str:
        return await self._run(
            goal,
            history,
            context,
            observer=self._make_delta_observer(on_delta),
        )

    async def run_stream_with_approval(
        self,
        goal: str,
        history: list[dict[str, Any]],
        context: str,
        *,
        on_delta: Callable[[str], None],
        execution_id: str,
        approval_handler: Any,
    ) -> str:
        return await self._run(
            goal,
            history,
            context,
            observer=self._make_delta_observer(on_delta),
            run_id=execution_id,
            approval_handler=approval_handler,
        )

    @staticmethod
    def _make_delta_observer(on_delta: Callable[[str], None]) -> Any:
        try:
            from langchain_core.callbacks import BaseCallbackHandler
        except ImportError as exc:
            raise AgentTurnError(
                "provider",
                "Streaming is unavailable because the agent runtime is not installed.",
            ) from exc

        class DeltaObserver(BaseCallbackHandler):
            run_inline = True

            def discovery(self, _tools: list[str], _failures: list[str]) -> None:
                return

            def on_llm_new_token(
                self,
                token: str | list[str | dict[str, Any]],
                *,
                chunk: GenerationChunk | ChatGenerationChunk | None = None,
                run_id: UUID,
                parent_run_id: UUID | None = None,
                tags: list[str] | None = None,
                **kwargs: Any,
            ) -> None:
                del run_id, parent_run_id, tags, kwargs
                if not isinstance(token, str):
                    return
                public_text = _public_text(token, chunk)
                if public_text:
                    on_delta(public_text)

        return DeltaObserver()

    async def _run(
        self,
        goal: str,
        history: list[dict[str, Any]],
        context: str,
        *,
        observer: Any = None,
        run_id: str | None = None,
        approval_handler: Any = None,
    ) -> str:
        runtime = self._ensure_runtime()
        prompt = f"{context}\n\nUser: {goal}" if context else goal
        run_options: dict[str, Any] = {
            "profile": self._profile,
            "max_usd": self._max_usd,
            "observer": observer,
        }
        if run_id is not None:
            run_options["run_id"] = run_id
        if approval_handler is not None:
            run_options["approval_handler"] = approval_handler
        result = await runtime.run(prompt, **run_options)
        answer = str(getattr(result, "answer", "") or "").strip()
        status = getattr(result, "status", "unknown")
        if status == "budget_exceeded":
            category = "budget"
            raise AgentTurnError(category, _failure_message(category))
        if status == "error":
            category = _failure_category(getattr(result, "error", ""))
            raise AgentTurnError(category, _failure_message(category))
        if not answer:
            raise AgentTurnError(
                "provider",
                "The configured model completed without a usable answer; "
                "the agent returned no answer.",
            )
        return answer

    async def aclose(self) -> None:
        """Close the app-scoped runtime resources owned by this turn runner."""
        if self._runtime is None:
            return
        close = getattr(self._runtime, "aclose", None)
        if callable(close):
            await close()
