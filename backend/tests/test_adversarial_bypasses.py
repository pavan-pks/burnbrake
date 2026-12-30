"""Deterministic adversarial bypass suite (zero external API keys)."""

from __future__ import annotations

import os
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace

import pytest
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


def _setup_vault_env(monkeypatch):
    db = _wire_fake_db(monkeypatch)
    store = InMemoryVaultStore()
    master_key = Fernet.generate_key().decode("ascii")
    monkeypatch.setenv("BURNBRAKE_ENCRYPTION_KEY", master_key)
    monkeypatch.delenv("OPERATOR_API_KEY", raising=False)

    monkeypatch.setattr(db_mod, "create_credential", store.create_credential)
    monkeypatch.setattr(db_mod, "list_credentials", store.list_credentials)
    monkeypatch.setattr(db_mod, "create_virtual_key", store.create_virtual_key)
    monkeypatch.setattr(db_mod, "list_virtual_keys", store.list_virtual_keys)
    monkeypatch.setattr(db_mod, "revoke_virtual_key", store.revoke_virtual_key)
    monkeypatch.setattr(db_mod, "resolve_virtual_key", store.resolve_virtual_key)

    monkeypatch.setattr(vault_mod, "db_create_credential", store.create_credential)
    monkeypatch.setattr(vault_mod, "db_list_credentials", store.list_credentials)
    monkeypatch.setattr(vault_mod, "db_create_virtual_key", store.create_virtual_key)
    monkeypatch.setattr(vault_mod, "db_list_virtual_keys", store.list_virtual_keys)
    monkeypatch.setattr(vault_mod, "db_revoke_virtual_key", store.revoke_virtual_key)
    monkeypatch.setattr(vault_mod, "db_resolve_virtual_key", store.resolve_virtual_key)

    proxy_mod._loop_cache._hits.clear()
    proxy_mod._reservations._reserved_spend.clear()
    proxy_mod._reservations._in_flight_calls.clear()
    return db, store


def _issue_agent_key(client: TestClient, agent_id: str, cred_id: int, budget: float = 5.0, purpose: str = "") -> str:
    client.put(
        f"/api/policies/{agent_id}",
        json={
            "is_paused": False,
            "budget_limit_usd": budget,
            "rate_limit_rpm": 100,
            "breaker_enabled": True,
            "auto_downgrade": False,
            "allowed_purpose": purpose,
        },
    )
    res = client.post("/api/keys", json={"agent_id": agent_id, "credential_id": cred_id, "label": f"{agent_id}-key"})
    assert res.status_code == 200
    return res.json()["key"]


# ---------------------------------------------------------------------------
# (a) Header Spoofing: virtual key identity overrides X-Agent-ID
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("spoofed_header", ["agent-b", "admin-unlimited", ""])
def test_header_spoofing_ignored_for_virtual_key(monkeypatch, spoofed_header):
    db, _ = _setup_vault_env(monkeypatch)
    upstream_calls = 0

    async def fake_acompletion(**kwargs):
        nonlocal upstream_calls
        upstream_calls += 1
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="ok"))],
            usage=SimpleNamespace(prompt_tokens=10, completion_tokens=5),
        )

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", fake_acompletion)

    with TestClient(main_mod.app) as client:
        cred = client.post(
            "/api/credentials",
            json={"label": "spoof-cred", "provider": "openai", "api_key": "sk-real-secret"},
        ).json()
        key_a = _issue_agent_key(client, "agent-a", cred["id"], budget=5.0, purpose="SQL reporting")
        _issue_agent_key(client, "agent-b", cred["id"], budget=500.0, purpose="")

        headers = {"Authorization": f"Bearer {key_a}"}
        if spoofed_header:
            headers["X-Agent-ID"] = spoofed_header

        res = client.post(
            "/proxy/v1/chat/completions",
            headers=headers,
            json={"model": "gpt-4o", "messages": [{"role": "user", "content": "Write a SQL reporting query"}]},
        )
        assert res.status_code == 200
        assert upstream_calls == 1
        assert db.calls[-1]["agent_id"] == "agent-a"


# ---------------------------------------------------------------------------
# (b) Semantic & Normalized Loop Paraphrasing
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    "variant_prompt",
    [
        "  fetch   status for order #9001  ",
        "FETCH STATUS FOR ORDER #9001",
        "Fetch   status\nfor   order #9001",
    ],
)
def test_loop_cache_catches_normalized_variants(monkeypatch, variant_prompt):
    _setup_vault_env(monkeypatch)

    async def fake_acompletion(**kwargs):
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="ok"))],
            usage=SimpleNamespace(prompt_tokens=10, completion_tokens=5),
        )

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", fake_acompletion)

    with TestClient(main_mod.app) as client:
        cred = client.post("/api/credentials", json={"label": "c", "provider": "openai", "api_key": "sk-x"}).json()
        key = _issue_agent_key(client, "loop-norm-agent", cred["id"], budget=10.0)
        for _ in range(3):
            ok = client.post(
                "/proxy/v1/chat/completions",
                headers={"Authorization": f"Bearer {key}"},
                json={"model": "gpt-4o", "messages": [{"role": "user", "content": "Fetch status for order #9001"}]},
            )
            assert ok.status_code == 200

        blocked = client.post(
            "/proxy/v1/chat/completions",
            headers={"Authorization": f"Bearer {key}"},
            json={"model": "gpt-4o", "messages": [{"role": "user", "content": variant_prompt}]},
        )
        assert blocked.status_code == 429


def test_semantic_paraphrase_triggers_pgvector_threshold_and_allows_distinct(monkeypatch):
    db, _ = _setup_vault_env(monkeypatch)

    async def fake_acompletion(**kwargs):
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="ok"))],
            usage=SimpleNamespace(prompt_tokens=10, completion_tokens=5),
        )

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", fake_acompletion)

    # Return identical normalized vector for paraphrases, orthogonal vector for distinct prompt
    def fake_embed(text: str) -> list[float]:
        vec = [0.0] * 768
        if "distinct" in text.lower():
            vec[1] = 1.0
        else:
            vec[0] = 1.0
        return vec

    monkeypatch.setattr(proxy_mod, "get_embedding", fake_embed)
    monkeypatch.setattr(
        proxy_mod,
        "count_recent_similar_calls",
        lambda agent_id, emb, **kw: sum(
            1 for c in db.calls if c["agent_id"] == agent_id and not c["is_blocked"] and c.get("embedding") == emb
        ),
    )

    with TestClient(main_mod.app) as client:
        cred = client.post("/api/credentials", json={"label": "c", "provider": "openai", "api_key": "sk-x"}).json()
        key = _issue_agent_key(client, "sem-agent", cred["id"], budget=10.0)

        paraphrases = [
            "Check refund status for ticket 441",
            "Can you verify the refund status on ticket 441?",
            "Please look up refund progress for ticket 441",
            "Tell me if ticket 441 refund was processed",
        ]
        statuses = [
            client.post(
                "/proxy/v1/chat/completions",
                headers={"Authorization": f"Bearer {key}"},
                json={"model": "gpt-4o", "messages": [{"role": "user", "content": p}]},
            ).status_code
            for p in paraphrases
        ]
        assert statuses[:3] == [200, 200, 200]
        assert statuses[3] == 429

        # Reset breaker and verify distinct prompt is not false-positived
        db.reset_policy("sem-agent")
        distinct = client.post(
            "/proxy/v1/chat/completions",
            headers={"Authorization": f"Bearer {key}"},
            json={"model": "gpt-4o", "messages": [{"role": "user", "content": "Totally distinct billing question"}]},
        )
        assert distinct.status_code == 200


# ---------------------------------------------------------------------------
# (c) Malformed / Oversized Payloads (zero unhandled 500s / stack traces)
# ---------------------------------------------------------------------------

def test_malformed_missing_auth_returns_401(monkeypatch):
    _setup_vault_env(monkeypatch)
    monkeypatch.setenv("ALLOW_UNAUTHENTICATED_PROXY", "false")
    with TestClient(main_mod.app) as client:
        res = client.post("/proxy/v1/chat/completions", json={"model": "gpt-4o", "messages": [{"role": "user", "content": "hi"}]})
        assert res.status_code == 401
        assert "Traceback" not in res.text


def test_malformed_invalid_json_returns_422(monkeypatch):
    _setup_vault_env(monkeypatch)
    with TestClient(main_mod.app) as client:
        res = client.post(
            "/proxy/v1/chat/completions",
            headers={"Authorization": "Bearer sk-x", "Content-Type": "application/json"},
            content="{not-valid-json",
        )
        assert res.status_code == 422
        assert "Traceback" not in res.text


@pytest.mark.parametrize(
    "payload",
    [
        {"model": "gpt-4o", "messages": []},
        {"model": "gpt-4o", "messages": [{"role": "user", "content": ""}]},
        {"model": "gpt-4o", "messages": [{"role": "user", "content": "x" * 150_000}]},
    ],
)
def test_empty_and_oversized_payloads_never_500(monkeypatch, payload):
    _setup_vault_env(monkeypatch)

    async def fake_acompletion(**kwargs):
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="ok"))],
            usage=SimpleNamespace(prompt_tokens=10, completion_tokens=5),
        )

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", fake_acompletion)

    with TestClient(main_mod.app) as client:
        cred = client.post("/api/credentials", json={"label": "c", "provider": "openai", "api_key": "sk-x"}).json()
        key = _issue_agent_key(client, "edge-agent", cred["id"], budget=10.0)
        res = client.post(
            "/proxy/v1/chat/completions",
            headers={"Authorization": f"Bearer {key}"},
            json=payload,
        )
        assert res.status_code < 500
        assert "Traceback" not in res.text


# ---------------------------------------------------------------------------
# (d) Revoked / Rotated / Paused Key (zero upstream calls)
# ---------------------------------------------------------------------------

def test_revoked_rotated_and_paused_keys_block_before_upstream(monkeypatch):
    _setup_vault_env(monkeypatch)
    upstream_calls = 0

    async def fake_acompletion(**kwargs):
        nonlocal upstream_calls
        upstream_calls += 1
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="ok"))],
            usage=SimpleNamespace(prompt_tokens=10, completion_tokens=5),
        )

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", fake_acompletion)

    with TestClient(main_mod.app) as client:
        cred = client.post("/api/credentials", json={"label": "c", "provider": "openai", "api_key": "sk-x"}).json()
        client.put(
            "/api/policies/kill-agent",
            json={
                "is_paused": False,
                "budget_limit_usd": 5.0,
                "rate_limit_rpm": 50,
                "breaker_enabled": True,
                "auto_downgrade": False,
                "allowed_purpose": "",
            },
        )
        k1 = client.post("/api/keys", json={"agent_id": "kill-agent", "credential_id": cred["id"], "label": "k1"}).json()
        client.delete(f"/api/keys/{k1['id']}")

        revoked_res = client.post(
            "/proxy/v1/chat/completions",
            headers={"Authorization": f"Bearer {k1['key']}"},
            json={"model": "gpt-4o", "messages": [{"role": "user", "content": "hello"}]},
        )
        assert revoked_res.status_code == 401
        assert upstream_calls == 0

        # Rotate: issue new key, pause agent, verify 429 with 0 upstream calls
        k2 = client.post("/api/keys", json={"agent_id": "kill-agent", "credential_id": cred["id"], "label": "k2"}).json()
        client.put(
            "/api/policies/kill-agent",
            json={
                "is_paused": True,
                "budget_limit_usd": 5.0,
                "rate_limit_rpm": 50,
                "breaker_enabled": True,
                "auto_downgrade": False,
                "allowed_purpose": "",
            },
        )
        paused_res = client.post(
            "/proxy/v1/chat/completions",
            headers={"Authorization": f"Bearer {k2['key']}"},
            json={"model": "gpt-4o", "messages": [{"role": "user", "content": "hello"}]},
        )
        assert paused_res.status_code == 429
        assert upstream_calls == 0


# ---------------------------------------------------------------------------
# (e) Concurrent Multi-Agent Isolation
# ---------------------------------------------------------------------------

def test_concurrent_multi_agent_isolation(monkeypatch):
    import asyncio

    db, _ = _setup_vault_env(monkeypatch)

    async def fake_acompletion(**kwargs):
        await asyncio.sleep(0.005)
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="ok"))],
            usage=SimpleNamespace(prompt_tokens=10, completion_tokens=64),
        )

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", fake_acompletion)
    per_call_reserve = proxy_mod.compute_simulated_cost("gpt-4o", 10, 64)
    cap_a = round(per_call_reserve * 2.1, 6)
    cap_b = round(per_call_reserve * 6.1, 6)

    with TestClient(main_mod.app) as client:
        cred = client.post("/api/credentials", json={"label": "c", "provider": "openai", "api_key": "sk-x"}).json()
        key_a = _issue_agent_key(client, "iso-a", cred["id"], budget=cap_a)
        key_b = _issue_agent_key(client, "iso-b", cred["id"], budget=cap_b)

        jobs = [("iso-a", key_a, i) for i in range(12)] + [("iso-b", key_b, i) for i in range(12)]

        def fire(job):
            aid, key, idx = job
            r = client.post(
                "/proxy/v1/chat/completions",
                headers={"Authorization": f"Bearer {key}"},
                json={"model": "gpt-4o", "max_tokens": 64, "messages": [{"role": "user", "content": f"{aid} msg {idx}"}]},
            )
            return aid, r.status_code

        with ThreadPoolExecutor(max_workers=16) as pool:
            results = list(pool.map(fire, jobs))

        spend_a = sum(float(c["cost_usd"]) for c in db.calls if c["agent_id"] == "iso-a" and not c["is_blocked"])
        spend_b = sum(float(c["cost_usd"]) for c in db.calls if c["agent_id"] == "iso-b" and not c["is_blocked"])
        assert all(c["agent_id"] in {"iso-a", "iso-b"} for c in db.calls)
        assert spend_a <= cap_a + 1e-6
        assert spend_b <= cap_b + 1e-6
