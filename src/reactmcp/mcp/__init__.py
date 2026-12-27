"""MCP connectivity: transport management, discovery, registry and profiles."""

from __future__ import annotations

from reactmcp.mcp.manager import (
    MCPManager,
    MCPServerConnection,
    MCPServerSessionPool,
    ServerFailure,
)
from reactmcp.mcp.models import ToolAnnotationsInfo, ToolCallResult, ToolSpec, make_model_tool_name
from reactmcp.mcp.registry import BUILTIN_PROFILES, ToolRegistry, ToolSelection

__all__ = [
    "BUILTIN_PROFILES",
    "MCPManager",
    "MCPServerConnection",
    "MCPServerSessionPool",
    "ServerFailure",
    "ToolAnnotationsInfo",
    "ToolCallResult",
    "ToolRegistry",
    "ToolSelection",
    "ToolSpec",
    "make_model_tool_name",
]
