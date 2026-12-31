"""Operating-system credential storage for the desktop application."""

from __future__ import annotations

import re
from types import ModuleType
from typing import Any

_ENV_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


class CredentialStoreUnavailable(RuntimeError):
    """Raised when no recommended operating-system credential backend is usable."""


class CredentialVault:
    """Store provider credentials in a recommended OS-backed keyring only."""

    service_name = "ReActor Desktop"

    @staticmethod
    def _validate_env_name(env_name: str) -> None:
        if not isinstance(env_name, str) or not _ENV_NAME.fullmatch(env_name):
            raise ValueError("credential reference must be an environment variable name")

    @staticmethod
    def _keyring() -> ModuleType:
        try:
            import keyring

            backend: Any = keyring.get_keyring()
            if not keyring.core.recommended(backend):
                raise CredentialStoreUnavailable(
                    "a recommended operating-system credential store is unavailable"
                )
            return keyring
        except CredentialStoreUnavailable:
            raise
        except Exception as exc:
            raise CredentialStoreUnavailable(
                "a recommended operating-system credential store is unavailable"
            ) from exc

    def is_available(self) -> bool:
        try:
            self._keyring()
        except CredentialStoreUnavailable:
            return False
        return True

    def get(self, env_name: str) -> str | None:
        self._validate_env_name(env_name)
        keyring = self._keyring()
        value: object = keyring.get_password(self.service_name, env_name)
        return value if isinstance(value, str) else None

    def set(self, env_name: str, secret: str) -> None:
        self._validate_env_name(env_name)
        if not isinstance(secret, str) or not secret.strip():
            raise ValueError("credential must not be empty")
        if len(secret) > 16_384:
            raise ValueError("credential is too long")
        keyring = self._keyring()
        keyring.set_password(self.service_name, env_name, secret)

    def delete(self, env_name: str) -> bool:
        self._validate_env_name(env_name)
        keyring = self._keyring()
        if keyring.get_password(self.service_name, env_name) is None:
            return False
        keyring.delete_password(self.service_name, env_name)
        return True
