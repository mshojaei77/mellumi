"""Operating-system credential vault contract tests."""

from __future__ import annotations

import sys
import types

import pytest

from reactmcp.desktop.credentials import CredentialStoreUnavailable, CredentialVault


def install_keyring(monkeypatch: pytest.MonkeyPatch, *, recommended: bool) -> dict[str, str]:
    stored: dict[str, str] = {}
    module = types.ModuleType("keyring")
    module.core = types.SimpleNamespace(recommended=lambda backend: recommended)
    module.get_keyring = lambda: object()
    module.get_password = lambda service, username: stored.get(f"{service}:{username}")
    module.set_password = lambda service, username, password: stored.__setitem__(
        f"{service}:{username}", password
    )
    module.delete_password = lambda service, username: stored.pop(f"{service}:{username}")
    monkeypatch.setitem(sys.modules, "keyring", module)
    return stored


def test_vault_round_trips_and_deletes_credentials_only_through_keyring(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    stored = install_keyring(monkeypatch, recommended=True)
    vault = CredentialVault()

    vault.set("AI_API_KEY", "synthetic-only-test-credential")
    assert vault.is_available()
    assert vault.get("AI_API_KEY") is not None
    assert len(stored) == 1
    assert vault.delete("AI_API_KEY") is True
    assert vault.get("AI_API_KEY") is None
    assert vault.delete("AI_API_KEY") is False


def test_vault_rejects_non_recommended_backends_without_storing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    stored = install_keyring(monkeypatch, recommended=False)
    vault = CredentialVault()

    with pytest.raises(CredentialStoreUnavailable):
        vault.set("AI_API_KEY", "synthetic-only-test-credential")
    assert stored == {}
    assert vault.is_available() is False


def test_vault_rejects_invalid_env_names_and_empty_credentials(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    stored = install_keyring(monkeypatch, recommended=True)
    vault = CredentialVault()

    with pytest.raises(ValueError):
        vault.set("AI-API-KEY", "synthetic-only-test-credential")
    with pytest.raises(ValueError):
        vault.set("AI_API_KEY", "   ")
    assert stored == {}
