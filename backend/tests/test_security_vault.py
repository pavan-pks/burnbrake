"""Security & Vault Integrity tests: key isolation, tenant boundaries, and fail-closed budget concurrency."""

from __future__ import annotations

import asyncio
import logging
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import database as db_mod
import main as main_mod
import proxy as proxy_mod
import vault as vault_mod
from tests.test_hardening import _wire_fake_db
from tests.test_virtual_keys import InMemoryVaultStore


def _setup_security_env(monkeypatch):
    db = _wire_fake_db(monkeypatch)
    store = InMemoryVaultStore()
    monkeypatch.setenv("BURNBRAKE_ENCRYPTION_KEY", Fernet.generate_key().decode("ascii"))

    for mod in (db_mod, vault_mod):
        attr_prefix = "db_" if mod is vault_mod else ""
        monkeypatch.setattr(mod, f"{attr_prefix}create_credential", store.create_credential)
        monkeypatch.setattr(mod, f"{attr_prefix}list_credentials", store.list_credentials)
        monkeypatch.setattr(mod, f"{attr_prefix}create_virtual_key", store.create_virtual_key)
        monkeypatch.setattr(mod, f"{attr_prefix}list_virtual_keys", store.list_virtual_keys)
        monkeypatch.setattr(mod, f"{attr_prefix}revoke_virtual_key", store.revoke_virtual_key)
        monkeypatch.setattr(mod, f"{attr_prefix}resolve_virtual_key", store.resolve_virtual_key)

    proxy_mod._loop_cache._hits.clear()
    proxy_mod._reservations._reserved_spend.clear()
    proxy_mod._reservations._in_flight_calls.clear()
    return db, store


def test_upstream_api_key_never_leaks_in_responses_or_logs(monkeypatch, caplog):
    _setup_security_env(monkeypatch)
    monkeypatch.delenv("OPERATOR_API_KEY", raising=False)
    secret = "sk-super-secret-upstream-key-987654321"

    async def failing_acompletion(**kwargs):
        raise RuntimeError(f"upstream failed with bearer {secret[:6]}")

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", failing_acompletion)

    with caplog.at_level(logging.DEBUG):
        with TestClient(main_mod.app) as client:
            cred = client.post(
                "/api/credentials",
                json={"label": "Sec Cred", "provider": "openai", "api_key": secret},
            )
            assert cred.status_code == 200
            assert secret not in cred.text

            creds_list = client.get("/api/credentials")
            assert secret not in creds_list.text

            key_res = client.post(
                "/api/keys",
                json={"agent_id": "sec-agent", "credential_id": cred.json()["id"], "label": "k"},
            )
            assert key_res.status_code == 200
            assert secret not in key_res.text
            vkey = key_res.json()["key"]

            err_res = client.post(
                "/proxy/v1/chat/completions",
                headers={"Authorization": f"Bearer {vkey}"},
                json={"model": "gpt-4o", "messages": [{"role": "user", "content": "hi"}]},
            )
            assert err_res.status_code == 502
            assert secret not in err_res.text

    assert secret not in caplog.text


def test_tenant_boundary_blocks_cross_agent_access_and_spoofing(monkeypatch):
    db, _ = _setup_security_env(monkeypatch)
    monkeypatch.setenv("OPERATOR_API_KEY", "op-secret-boundary")

    async def fake_acompletion(**kwargs):
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="ok"))],
            usage=SimpleNamespace(prompt_tokens=10, completion_tokens=10),
        )

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", fake_acompletion)

    with TestClient(main_mod.app) as client:
        op_headers = {"X-Operator-Key": "op-secret-boundary"}
        cred = client.post(
            "/api/credentials",
            headers=op_headers,
            json={"label": "Prod", "provider": "openai", "api_key": "sk-real-key"},
        ).json()
        client.put(
            "/api/policies/agent-a",
            headers=op_headers,
            json={"is_paused": False, "budget_limit_usd": 5.0, "rate_limit_rpm": 50, "breaker_enabled": True, "auto_downgrade": False, "allowed_purpose": ""},
        )
        client.put(
            "/api/policies/agent-b",
            headers=op_headers,
            json={"is_paused": False, "budget_limit_usd": 50.0, "rate_limit_rpm": 50, "breaker_enabled": True, "auto_downgrade": False, "allowed_purpose": ""},
        )
        key_a = client.post("/api/keys", headers=op_headers, json={"agent_id": "agent-a", "credential_id": cred["id"], "label": "a"}).json()["key"]

        # Agent A virtual key cannot access operator/audit endpoints for Agent B
        assert client.put("/api/policies/agent-b", headers={"Authorization": f"Bearer {key_a}"}, json={"is_paused": True, "budget_limit_usd": 1.0, "rate_limit_rpm": 10, "breaker_enabled": True, "auto_downgrade": False, "allowed_purpose": ""}).status_code == 401
        assert client.post("/agents/investigate", headers={"Authorization": f"Bearer {key_a}"}, json={"agent_id": "agent-b"}).status_code == 401
        assert client.post("/agents/approve", headers={"Authorization": f"Bearer {key_a}"}, json={"thread_id": "t", "approved": True}).status_code == 401

        # Spoofing X-Agent-ID: agent-b using Agent A's virtual key still binds to agent-a
        r = client.post(
            "/proxy/v1/chat/completions",
            headers={"Authorization": f"Bearer {key_a}", "X-Agent-ID": "agent-b"},
            json={"model": "gpt-4o", "messages": [{"role": "user", "content": "hello"}]},
        )
        assert r.status_code == 200
        assert db.calls[-1]["agent_id"] == "agent-a"


def test_fail_closed_budget_concurrency_zero_overshoot(monkeypatch):
    db, _ = _setup_security_env(monkeypatch)
    monkeypatch.delenv("OPERATOR_API_KEY", raising=False)

    async def slow_acompletion(**kwargs):
        await asyncio.sleep(0.005)
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="ok"))],
            usage=SimpleNamespace(prompt_tokens=10, completion_tokens=64),
        )

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", slow_acompletion)
    per_call = proxy_mod.compute_simulated_cost("gpt-4o", 10, 64)
    tight_cap = round(per_call * 2.2, 6)

    with TestClient(main_mod.app) as client:
        cred = client.post("/api/credentials", json={"label": "C", "provider": "openai", "api_key": "sk-real"}).json()
        client.put(
            "/api/policies/ceil-agent",
            json={"is_paused": False, "budget_limit_usd": tight_cap, "rate_limit_rpm": 200, "breaker_enabled": False, "auto_downgrade": False, "allowed_purpose": ""},
        )
        vkey = client.post("/api/keys", json={"agent_id": "ceil-agent", "credential_id": cred["id"], "label": "k"}).json()["key"]

        def fire(i: int) -> int:
            return client.post(
                "/proxy/v1/chat/completions",
                headers={"Authorization": f"Bearer {vkey}"},
                json={"model": "gpt-4o", "max_tokens": 64, "messages": [{"role": "user", "content": f"msg {i}"}]},
            ).status_code

        with ThreadPoolExecutor(max_workers=20) as pool:
            statuses = list(pool.map(fire, range(20)))

        assert statuses.count(200) <= 2
        assert statuses.count(429) >= 18
        total_spend = sum(float(c["cost_usd"]) for c in db.calls if c["agent_id"] == "ceil-agent" and not c["is_blocked"])
        assert total_spend <= tight_cap + 1e-6
