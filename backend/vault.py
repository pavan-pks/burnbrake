"""Encrypted upstream credential custody and BurnBrake virtual key management."""

from __future__ import annotations

import base64
import hashlib
import logging
import os
import secrets
from typing import Any, Optional

from cryptography.fernet import Fernet, InvalidToken

from database import (
    create_credential as db_create_credential,
    create_virtual_key as db_create_virtual_key,
    delete_credential as db_delete_credential,
    delete_virtual_key_permanently as db_delete_virtual_key_permanently,
    list_credentials as db_list_credentials,
    list_virtual_keys as db_list_virtual_keys,
    resolve_virtual_key as db_resolve_virtual_key,
    revoke_virtual_key as db_revoke_virtual_key,
)

logger = logging.getLogger("burnbrake.vault")
VIRTUAL_KEY_PREFIX = "bb_live_"


def _derive_fernet() -> Fernet:
    raw = os.getenv("BURNBRAKE_ENCRYPTION_KEY", "").strip()
    if not raw:
        raw = os.getenv("OPERATOR_API_KEY", "").strip()
        if raw:
            logger.warning("BURNBRAKE_ENCRYPTION_KEY unset; falling back to OPERATOR_API_KEY")
    if not raw:
        if os.getenv("ALLOW_DEV_VAULT_FALLBACK", "").strip().lower() in {"1", "true", "yes"} or os.getenv("PYTEST_CURRENT_TEST"):
            raw = "burnbrake-local-dev-vault-key"
        else:
            raise RuntimeError("BURNBRAKE_ENCRYPTION_KEY is required in production")
    digest = hashlib.sha256(raw.encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_secret(plaintext: str) -> str:
    return _derive_fernet().encrypt(plaintext.encode("utf-8")).decode("utf-8")


def decrypt_secret(ciphertext: str) -> str:
    return _derive_fernet().decrypt(ciphertext.encode("utf-8")).decode("utf-8")


def hash_virtual_key(raw_key: str) -> str:
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


def _mask_key(raw_key: str) -> str:
    trimmed = raw_key.strip()
    if len(trimmed) <= 8:
        return "****"
    return f"{trimmed[:4]}...{trimmed[-4:]}"


def create_credential(label: str, provider: str, api_key: str) -> dict[str, Any]:
    encrypted = encrypt_secret(api_key.strip())
    hint = _mask_key(api_key)
    row = db_create_credential(label.strip(), provider.strip().lower(), encrypted, hint)
    return {
        "id": row["id"],
        "label": row["label"],
        "provider": row["provider"],
        "key_hint": row["key_hint"],
    }


def list_credentials() -> list[dict[str, Any]]:
    return db_list_credentials()


def delete_credential(credential_id: int) -> bool:
    return db_delete_credential(credential_id)


def issue_virtual_key(agent_id: str, credential_id: int, label: str = "") -> dict[str, Any]:
    raw_key = f"{VIRTUAL_KEY_PREFIX}{secrets.token_urlsafe(24)}"
    key_hash = hash_virtual_key(raw_key)
    key_prefix = f"{raw_key[:14]}..."
    row = db_create_virtual_key(
        key_hash=key_hash,
        key_prefix=key_prefix,
        agent_id=agent_id.strip(),
        credential_id=int(credential_id),
        label=label.strip() or f"{agent_id.strip()} key",
    )
    return {
        "id": row["id"],
        "key": raw_key,
        "key_prefix": row["key_prefix"],
        "agent_id": row["agent_id"],
        "credential_id": row["credential_id"],
        "label": row["label"],
        "revoked": bool(row.get("revoked", False)),
    }


def list_virtual_keys() -> list[dict[str, Any]]:
    return db_list_virtual_keys()


def revoke_virtual_key(key_id: int) -> bool:
    return db_revoke_virtual_key(key_id)


def delete_virtual_key_permanently(key_id: int) -> str:
    return db_delete_virtual_key_permanently(key_id)


def authenticate_virtual_key(raw_key: str) -> Optional[dict[str, Any]]:
    """
    Resolve a `bb_live_...` token into `{agent_id, provider, upstream_api_key}`.
    Returns None if unknown or revoked.
    """
    if not raw_key or not raw_key.startswith(VIRTUAL_KEY_PREFIX):
        return None
    record = db_resolve_virtual_key(hash_virtual_key(raw_key.strip()))
    if not record or record.get("revoked"):
        return None
    try:
        upstream_api_key = decrypt_secret(record["encrypted_key"])
    except InvalidToken:
        logger.warning("Virtual key %s failed decryption (encryption key rotated?)", record.get("id"))
        return None
    return {
        "key_id": record["id"],
        "agent_id": record["agent_id"],
        "provider": record["provider"],
        "upstream_api_key": upstream_api_key,
    }
