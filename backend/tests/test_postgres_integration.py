"""Real-PostgreSQL + pgvector integration tests.

Runs automatically when TEST_DATABASE_URL is set (e.g. in CI against pgvector/pgvector:pg16).
Skipped locally when no live Postgres instance is configured.
"""

from __future__ import annotations

import os
import uuid

import pytest

TEST_DB_URL = os.getenv("TEST_DATABASE_URL", "").strip()

pytestmark = pytest.mark.skipif(
    not TEST_DB_URL,
    reason="TEST_DATABASE_URL not set; skipping real-Postgres integration tests",
)


@pytest.fixture()
def pg_db(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", TEST_DB_URL)
    import database

    database.init_db()
    yield database


def test_postgres_policy_and_virtual_key_lifecycle(pg_db):
    import vault

    agent_id = f"pg-agent-{uuid.uuid4().hex[:8]}"
    pg_db.upsert_policy(
        agent_id=agent_id,
        is_paused=False,
        budget_limit_usd=12.5,
        rate_limit_rpm=45,
        breaker_enabled=True,
        circuit_tripped=False,
        auto_downgrade=True,
        allowed_purpose="SQL analytics and read-only reporting",
    )

    policy = pg_db.get_policy(agent_id)
    assert policy["agent_id"] == agent_id
    assert policy["budget_limit_usd"] == pytest.approx(12.5)
    assert policy["rate_limit_rpm"] == 45
    assert policy["allowed_purpose"] == "SQL analytics and read-only reporting"

    # Encrypt and store an upstream credential, then issue + resolve + revoke a virtual key
    cred = vault.create_credential(
        label="CI OpenAI",
        provider="openai",
        api_key="sk-test-upstream-secret-9999",
    )
    assert cred["id"] > 0

    vkey = vault.issue_virtual_key(
        agent_id=agent_id,
        credential_id=cred["id"],
        label="CI virtual key",
    )
    raw_vkey = vkey["key"]
    assert vkey["agent_id"] == agent_id
    assert vkey["revoked"] is False

    resolved = pg_db.resolve_virtual_key(vault.hash_virtual_key(raw_vkey))
    assert resolved is not None
    assert resolved["agent_id"] == agent_id
    assert resolved["revoked"] is False
    assert vault.decrypt_secret(resolved["encrypted_key"]) == "sk-test-upstream-secret-9999"

    assert pg_db.revoke_virtual_key(vkey["id"]) is True
    resolved_after = pg_db.resolve_virtual_key(vault.hash_virtual_key(raw_vkey))
    assert resolved_after is not None
    assert resolved_after["revoked"] is True

    # Cleanup
    assert pg_db.delete_credential(cred["id"]) is True


def test_postgres_pgvector_similarity_and_projections(pg_db):
    from projections import compute_spend_projection

    agent_id = f"pg-vec-{uuid.uuid4().hex[:8]}"
    pg_db.upsert_policy(
        agent_id=agent_id,
        is_paused=False,
        budget_limit_usd=10.0,
        rate_limit_rpm=60,
        breaker_enabled=True,
        circuit_tripped=False,
        auto_downgrade=True,
        allowed_purpose="Customer support triage",
    )

    emb = [0.5] + [0.0] * 767
    for idx in range(3):
        pg_db.insert_call(
            {
                "agent_id": agent_id,
                "model": "gpt-4o",
                "prompt": f"Repeated support triage query #{idx}",
                "tokens_in": 120,
                "tokens_out": 40,
                "cost_usd": 0.02,
                "unprotected_cost_usd": 0.04,
                "latency_ms": 110.0,
                "is_blocked": False,
                "embedding": emb,
            }
        )

    similar_count = pg_db.count_recent_similar_calls(
        agent_id=agent_id,
        embedding=emb,
        minutes=5,
    )
    assert similar_count == 3

    spend = pg_db.get_agent_spend(agent_id)
    assert spend == pytest.approx(0.06, abs=1e-6)

    rpm_count = pg_db.count_calls_last_minute(agent_id)
    assert rpm_count == 3

    agent_calls = pg_db.get_calls_for_agent(agent_id, lookback_hours=24)
    proj = compute_spend_projection(agent_calls, budget_limit_usd=10.0)
    assert proj["current_spend_usd"] == pytest.approx(0.06, abs=1e-6)
    assert proj["projected_24h_usd"] > 0.0
    assert proj["hours_to_cap_exhaustion"] is not None
    assert proj["hours_to_cap_exhaustion"] > 0.0
