import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import main as main_mod
import proxy as proxy_mod
from tests.test_invariants import InMemoryFakeDB


class InMemoryVaultStore:
    def __init__(self) -> None:
        self.credentials: dict[int, dict] = {}
        self.virtual_keys: dict[int, dict] = {}
        self._cred_seq = 1
        self._key_seq = 1

    def create_credential(self, label: str, provider: str, encrypted_key: str, key_hint: str) -> dict:
        cid = self._cred_seq
        self._cred_seq += 1
        row = {
            "id": cid,
            "label": label,
            "provider": provider,
            "encrypted_key": encrypted_key,
            "key_hint": key_hint,
        }
        self.credentials[cid] = row
        return dict(row)

    def list_credentials(self) -> list[dict]:
        return [
            {"id": c["id"], "label": c["label"], "provider": c["provider"], "key_hint": c["key_hint"]}
            for c in self.credentials.values()
        ]

    def create_virtual_key(self, key_hash: str, key_prefix: str, agent_id: str, credential_id: int, label: str) -> dict:
        kid = self._key_seq
        self._key_seq += 1
        row = {
            "id": kid,
            "key_hash": key_hash,
            "key_prefix": key_prefix,
            "agent_id": agent_id,
            "credential_id": credential_id,
            "label": label,
            "revoked": False,
        }
        self.virtual_keys[kid] = row
        return dict(row)

    def list_virtual_keys(self) -> list[dict]:
        out = []
        for k in self.virtual_keys.values():
            cred = self.credentials.get(k["credential_id"], {})
            out.append(
                {
                    "id": k["id"],
                    "key_prefix": k["key_prefix"],
                    "agent_id": k["agent_id"],
                    "credential_id": k["credential_id"],
                    "provider": cred.get("provider", ""),
                    "label": k["label"],
                    "revoked": k["revoked"],
                }
            )
        return out

    def resolve_virtual_key(self, key_hash: str) -> dict | None:
        for k in self.virtual_keys.values():
            if k["key_hash"] == key_hash:
                cred = self.credentials.get(k["credential_id"])
                if not cred:
                    return None
                return {
                    "id": k["id"],
                    "agent_id": k["agent_id"],
                    "revoked": k["revoked"],
                    "provider": cred["provider"],
                    "encrypted_key": cred["encrypted_key"],
                }
        return None

    def revoke_virtual_key(self, key_id: int) -> bool:
        if key_id not in self.virtual_keys:
            return False
        self.virtual_keys[key_id]["revoked"] = True
        return True


def test_virtual_key_binds_agent_identity_decrypts_upstream_and_blocks_revoked(monkeypatch):
    monkeypatch.setenv("BURNBRAKE_ENCRYPTION_KEY", "test-master-secret-for-burnbrake-vault")
    db = InMemoryFakeDB()
    vault_store = InMemoryVaultStore()

    monkeypatch.setattr(main_mod, "init_db", lambda: None)
    monkeypatch.setattr(main_mod, "upsert_policy", db.upsert_policy)
    monkeypatch.setattr(main_mod, "get_workbench_mode", lambda: True)
    monkeypatch.setattr(proxy_mod, "get_workbench_mode", lambda: True)
    monkeypatch.setattr(proxy_mod, "insert_call", db.insert_call)
    monkeypatch.setattr(proxy_mod, "get_policy", db.get_policy)
    monkeypatch.setattr(proxy_mod, "get_agent_spend", db.get_agent_spend)
    monkeypatch.setattr(proxy_mod, "count_calls_last_minute", db.count_calls_last_minute)
    monkeypatch.setattr(proxy_mod, "count_recent_similar_calls", db.count_recent_similar_calls)
    monkeypatch.setattr(proxy_mod, "get_embedding", lambda _text: [0.1] * 768)
    proxy_mod._loop_cache.clear()

    import vault as vault_mod

    monkeypatch.setattr(vault_mod, "db_create_credential", vault_store.create_credential)
    monkeypatch.setattr(vault_mod, "db_list_credentials", vault_store.list_credentials)
    monkeypatch.setattr(vault_mod, "db_create_virtual_key", vault_store.create_virtual_key)
    monkeypatch.setattr(vault_mod, "db_list_virtual_keys", vault_store.list_virtual_keys)
    monkeypatch.setattr(vault_mod, "db_resolve_virtual_key", vault_store.resolve_virtual_key)
    monkeypatch.setattr(vault_mod, "db_revoke_virtual_key", vault_store.revoke_virtual_key)

    captured = {}

    async def fake_acompletion(**kwargs):
        captured.update(kwargs)
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="verified ok"))],
            usage=SimpleNamespace(prompt_tokens=15, completion_tokens=10),
        )

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", fake_acompletion)

    with TestClient(main_mod.app) as client:
        cred_res = client.post(
            "/api/credentials",
            json={"label": "Prod OpenAI", "provider": "openai", "api_key": "sk-real-upstream-secret-999"},
        )
        assert cred_res.status_code == 200
        cred_id = cred_res.json()["id"]
        assert "sk-real-upstream-secret-999" not in cred_res.text

        key_res = client.post(
            "/api/keys",
            json={"agent_id": "support-agent", "credential_id": cred_id, "label": "Support Prod Key"},
        )
        assert key_res.status_code == 200
        raw_virtual_key = key_res.json()["key"]
        key_id = key_res.json()["id"]
        assert raw_virtual_key.startswith("bb_live_")

        # Spoofing X-Agent-ID must NOT override the virtual key's bound agent_id
        proxy_res = client.post(
            "/proxy/v1/chat/completions",
            headers={
                "Authorization": f"Bearer {raw_virtual_key}",
                "X-Agent-ID": "spoofed-evil-agent",
            },
            json={"model": "gpt-4o", "messages": [{"role": "user", "content": "Hello"}]},
        )
        assert proxy_res.status_code == 200
        assert captured["api_key"] == "sk-real-upstream-secret-999"
        assert db.calls[-1]["agent_id"] == "support-agent"

        # Revoking the key immediately blocks subsequent proxy calls with 401
        rev_res = client.delete(f"/api/keys/{key_id}")
        assert rev_res.status_code == 200
        blocked_res = client.post(
            "/proxy/v1/chat/completions",
            headers={"Authorization": f"Bearer {raw_virtual_key}"},
            json={"model": "gpt-4o", "messages": [{"role": "user", "content": "Hello again"}]},
        )
        assert blocked_res.status_code == 401
