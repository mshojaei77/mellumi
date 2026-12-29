"""Integration catalog and connection registry tests."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from reactmcp.personal import IntegrationStore


def test_catalog_requires_complete_metadata(tmp_path: Path) -> None:
    store = IntegrationStore(tmp_path / "catalog.db")
    try:
        catalog = store.catalog()
        ids = {item["id"] for item in catalog}
        assert {"exa", "firecrawl", "filesystem", "browser", "gmail"} <= ids
        for item in catalog:
            assert item["name"] and item["description"]
            assert item["publisher"]
            assert item["capabilities"]
            assert item["required_permissions"]
            assert item["setup"]
            assert item["status"] in {
                "available",
                "needs_configuration",
                "needs_registration",
                "blocked",
            }
            assert item["auth"] in {"none", "api_key", "oauth", "browser"}
            assert item["install"] in {"builtin", "mcp", "managed"}
            assert item["platforms"]
        assert store.get_integration("exa")["status"] == "available"
        assert store.get_integration("gmail")["status"] == "needs_registration"
        assert store.get_integration("missing") is None
    finally:
        store.close()


def test_connect_stores_configuration_without_secrets(tmp_path: Path) -> None:
    store = IntegrationStore(tmp_path / "reactor.db")
    try:
        connection = store.connect(
            "exa",
            server_name="exa",
            transport="stdio",
            command="python",
            args=["servers/exa_web_search.py"],
            credential_env="EXA_API_KEY",
        )
        assert connection["integration_id"] == "exa"
        assert connection["enabled"] is True
        assert connection["trusted"] is False
        assert connection["credential_env"] == "EXA_API_KEY"

        # Only the env var name is persisted, never a value.
        stored = store.get_connection(connection["id"])
        assert stored is not None
        assert stored["credential_env"] == "EXA_API_KEY"
        assert "sk-" not in json.dumps(stored)

        # Secrets are not accepted as environment-variable names.
        try:
            store.connect(
                "firecrawl",
                server_name="firecrawl",
                transport="stdio",
                command="python",
                credential_env="sk-super-secret-value",
            )
        except ValueError:
            pass
        else:
            raise AssertionError("secret-looking credential_env was accepted")
    finally:
        store.close()


def test_duplicate_connections_and_disable_disable_persist(tmp_path: Path) -> None:
    store = IntegrationStore(tmp_path / "reactor.db")
    try:
        first = store.connect(
            "exa",
            server_name="exa",
            transport="stdio",
            command="python",
            args=["servers/exa_web_search.py"],
        )
        try:
            store.connect(
                "exa",
                server_name="exa",
                transport="stdio",
                command="python",
            )
        except ValueError:
            pass
        else:
            raise AssertionError("duplicate connection was allowed")

        assert store.set_enabled(first["id"], False) is True
        assert store.get_connection(first["id"])["enabled"] is False
        assert store.list_connections(enabled=False) != []

        assert store.disconnect(first["id"]) is True
        assert store.get_connection(first["id"]) is None
        assert store.list_connections() == []
    finally:
        store.close()


def test_executable_mcp_servers_require_explicit_trust(tmp_path: Path) -> None:
    store = IntegrationStore(tmp_path / "reactor.db")
    try:
        with pytest.raises(ValueError, match="trusted"):
            store.connect(
                "filesystem",
                server_name="filesystem",
                transport="stdio",
                command="npx",
                args=["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
            )
        connection = store.connect(
            "filesystem",
            server_name="filesystem",
            transport="stdio",
            command="npx",
            args=["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
            trusted=True,
        )
        assert connection["trusted"] is True
    finally:
        store.close()


def test_stdio_connection_names_and_arguments_are_bounded(tmp_path: Path) -> None:
    store = IntegrationStore(tmp_path / "reactor.db")
    try:
        with pytest.raises(ValueError, match="server_name"):
            store.connect(
                "filesystem",
                server_name="../files",
                transport="stdio",
                command="npx",
                args=["-y", "@modelcontextprotocol/server-filesystem"],
                trusted=True,
            )
        with pytest.raises(ValueError, match="arguments"):
            store.connect(
                "filesystem",
                server_name="files",
                transport="stdio",
                command="npx",
                args=["x" * 4097],
                trusted=True,
            )

        store.connect(
            "filesystem",
            server_name="files",
            transport="stdio",
            command="npx",
            args=["-y", "@modelcontextprotocol/server-filesystem"],
            trusted=True,
        )
        with pytest.raises(ValueError, match="server name"):
            store.connect(
                "browser",
                server_name="files",
                transport="stdio",
                command="npx",
                args=["-y", "@playwright/mcp"],
                trusted=True,
            )
    finally:
        store.close()


def test_connection_input_rejects_malformed_args_credentials_and_display_names(
    tmp_path: Path,
) -> None:
    store = IntegrationStore(tmp_path / "reactor.db")
    try:
        with pytest.raises(ValueError, match="arguments must be a list"):
            store.connect(
                "filesystem",
                server_name="files",
                transport="stdio",
                command="npx",
                args="--help",  # type: ignore[arg-type]
                trusted=True,
            )
        with pytest.raises(ValueError, match="display_name"):
            store.connect(
                "filesystem",
                server_name="files",
                transport="stdio",
                command="npx",
                args=["-y", "@modelcontextprotocol/server-filesystem"],
                display_name="files\nignored",
                trusted=True,
            )
        with pytest.raises(ValueError, match="without credentials"):
            store.connect(
                "filesystem",
                server_name="files",
                transport="streamable_http",
                url="https://example.test/mcp?access-token=not-persisted",
                trusted=True,
            )
        assert store.list_connections() == []
    finally:
        store.close()


def test_registration_required_integrations_are_not_connectable(tmp_path: Path) -> None:
    store = IntegrationStore(tmp_path / "reactor.db")
    try:
        with pytest.raises(ValueError, match="not connectable"):
            store.connect(
                "gmail",
                server_name="gmail",
                transport="stdio",
                command="python",
            )
        assert store.list_connections() == []
    finally:
        store.close()


def test_health_status_and_restart_survival(tmp_path: Path) -> None:
    db_path = tmp_path / "reactor.db"
    store = IntegrationStore(db_path)
    connection = store.connect(
        "exa",
        server_name="exa",
        transport="stdio",
        command="python",
        args=["servers/exa_web_search.py"],
    )
    assert store.record_health(connection["id"], True) is True
    assert store.record_health(connection["id"], False, error="spawn failed") is True
    store.close()

    reopened = IntegrationStore(db_path)
    try:
        stored = reopened.get_connection(connection["id"])
        assert stored is not None
        assert stored["last_health"] == "unhealthy"
        assert stored["last_error"] == "spawn failed"
        assert len(reopened.list_connections()) == 1
    finally:
        reopened.close()
