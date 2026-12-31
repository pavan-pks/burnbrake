"""Tests for the multi-agent LangGraph governance workflow (ToolNode, MemorySaver, interrupt/Command)."""

from __future__ import annotations

import sys
from datetime import datetime, timezone
from pathlib import Path

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import agents.governance_graph as gov_mod
import agents.tools as tools_mod
import main as main_mod
from tests.test_hardening import _wire_fake_db


def _wire_governance_db(monkeypatch):
    db = _wire_fake_db(monkeypatch)

    def fake_get_all_calls(limit: int = 200):
        return list(reversed(db.calls))[:limit]

    def fake_get_all_agents():
        return [db.get_policy(aid) for aid in db.policies]

    monkeypatch.setattr(tools_mod.db_mod, "get_all_calls", fake_get_all_calls)
    monkeypatch.setattr(tools_mod.db_mod, "get_all_agents", fake_get_all_agents)
    monkeypatch.setattr(gov_mod.db_mod, "get_all_calls", fake_get_all_calls)
    monkeypatch.setattr(gov_mod.db_mod, "get_all_agents", fake_get_all_agents)
    monkeypatch.setattr(gov_mod.db_mod, "get_policy", db.get_policy)
    monkeypatch.setattr(gov_mod.db_mod, "upsert_policy", db.upsert_policy)
    return db


def _seed_policy(db, agent_id: str, budget_limit_usd: float = 5.0, allowed_purpose: str = ""):
    db.upsert_policy(
        agent_id=agent_id,
        is_paused=False,
        budget_limit_usd=budget_limit_usd,
        rate_limit_rpm=60,
        breaker_enabled=True,
        circuit_tripped=False,
        auto_downgrade=False,
        allowed_purpose=allowed_purpose,
    )


def _seed_call(db, agent_id: str, prompt: str, cost_usd: float = 0.01, is_blocked: bool = False, block_reason: str = ""):
    db.insert_call(
        {
            "agent_id": agent_id,
            "prompt": prompt,
            "model": "gpt-4o",
            "cost_usd": cost_usd,
            "is_blocked": is_blocked,
            "block_reason": block_reason,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
    )


def test_governance_healthy_short_circuits(monkeypatch):
    db = _wire_governance_db(monkeypatch)
    _seed_policy(db, "healthy-agent", budget_limit_usd=5.0)
    _seed_call(db, "healthy-agent", "unique query 1", cost_usd=0.01, is_blocked=False)

    res = gov_mod.investigate_incident("healthy-agent", window_minutes=60)
    assert res["severity"] == "healthy"
    assert res["nodes_visited"] == ["triage_supervisor"]
    assert res["interrupted"] is False
    assert res["resolution_status"] == "healthy_noop"


def test_governance_loop_storm_tools_verifier_retry_and_interrupt(monkeypatch):
    db = _wire_governance_db(monkeypatch)
    _seed_policy(db, "storm-agent", budget_limit_usd=10.0)
    for i in range(4):
        _seed_call(
            db,
            "storm-agent",
            "Fetch status for order #1042",
            cost_usd=0.05 if i < 3 else 0.0,
            is_blocked=(i == 3),
            block_reason="100% loop match (fast-path cache)" if i == 3 else "",
        )

    # First, force simulator to hit verifier retry once by pre-rejecting the 50% cap candidate
    res = gov_mod.investigate_incident("storm-agent", window_minutes=60, thread_id="thread-storm-1")
    assert res["severity"] == "loop_storm"
    assert "forensics_agent" in res["nodes_visited"]
    assert "policy_simulator_agent" in res["nodes_visited"]
    assert "verifier_node" in res["nodes_visited"]
    assert res["interrupted"] is True
    assert res["proposal"]["patch_type"] == "budget_cap"
    assert any(tc["tool"] == "detect_repeat_prompt_clusters" for tc in res["tool_calls"])
    assert any(tc["tool"] == "simulate_budget_cap" for tc in res["tool_calls"])

    # Approve via Command(resume=...) and verify policy updated
    approved = gov_mod.approve_incident("thread-storm-1", approved=True)
    assert approved["interrupted"] is False
    assert approved["approved"] is True
    assert approved["resolution_status"] == "approved"
    assert db.get_policy("storm-agent")["budget_limit_usd"] == res["proposal"]["proposed_budget_cap_usd"]


def test_governance_verifier_retries_when_false_blocks_too_high(monkeypatch):
    db = _wire_governance_db(monkeypatch)
    _seed_policy(db, "retry-agent", budget_limit_usd=10.0)
    for i in range(5):
        _seed_call(
            db,
            "retry-agent",
            "repeat prompt" if i < 2 else f"distinct prompt {i}",
            cost_usd=0.50,
            is_blocked=False,
        )

    res = gov_mod.investigate_incident("retry-agent", window_minutes=60, thread_id="thread-retry-1")
    assert res["severity"] == "loop_storm"
    # Tight 50% cap creates >1 false blocks on distinct calls, triggering verifier retry loop (max 2)
    assert res["verifier_retries"] >= 1
    assert res["verifier_retries"] <= 2
    assert res["interrupted"] is True


def test_governance_scope_drift_and_rejection_persists(monkeypatch):
    db = _wire_governance_db(monkeypatch)
    _seed_policy(db, "drift-agent", budget_limit_usd=5.0, allowed_purpose="Customer support triage")
    _seed_call(db, "drift-agent", "How do I get a refund on my invoice?", cost_usd=0.01, is_blocked=False)
    _seed_call(
        db,
        "drift-agent",
        "Write a poem about sunset beaches",
        cost_usd=0.0,
        is_blocked=True,
        block_reason="OFF_SCOPE: disallowed personal/creative intent",
    )

    first = gov_mod.investigate_incident("drift-agent", window_minutes=60, thread_id="thread-drift-1")
    assert first["severity"] == "scope_drift"
    assert "purpose_tuner_agent" in first["nodes_visited"]
    assert first["proposal"]["patch_type"] == "purpose_rule"
    assert first["interrupted"] is True
    first_sig = first["proposal"]["signature"]

    rejected = gov_mod.approve_incident("thread-drift-1", approved=False, feedback="Too broad")
    assert rejected["approved"] is False
    assert rejected["resolution_status"] == "rejected"
    assert first_sig in rejected["rejected_signatures"]

    # Re-investigating on the same thread_id must not re-propose the rejected signature
    second = gov_mod.investigate_incident("drift-agent", window_minutes=60, thread_id="thread-drift-1")
    assert second["interrupted"] is True
    assert second["proposal"]["signature"] != first_sig


def test_agents_investigate_and_approve_api_endpoints(monkeypatch):
    db = _wire_governance_db(monkeypatch)
    monkeypatch.delenv("OPERATOR_API_KEY", raising=False)
    _seed_policy(db, "api-storm", budget_limit_usd=8.0)
    for _ in range(3):
        _seed_call(db, "api-storm", "looping call", cost_usd=0.1, is_blocked=False)

    with TestClient(main_mod.app) as client:
        inv = client.post("/agents/investigate", json={"agent_id": "api-storm", "window_minutes": 60})
        assert inv.status_code == 200
        body = inv.json()
        assert body["severity"] == "loop_storm"
        assert body["interrupted"] is True
        assert body["thread_id"]

        app_res = client.post(
            "/agents/approve",
            json={"thread_id": body["thread_id"], "approved": True, "feedback": "LGTM"},
        )
        assert app_res.status_code == 200
        assert app_res.json()["approved"] is True
        assert app_res.json()["resolution_status"] == "approved"


def test_governance_zero_savings_critic_terminates_at_max_2_retries(monkeypatch):
    db = _wire_governance_db(monkeypatch)
    _seed_policy(db, "noop-agent", budget_limit_usd=5.0)
    # Force loop_storm via blocked event, but $0.00 spend so simulate_budget_cap yields $0.00 saved
    _seed_call(
        db,
        "noop-agent",
        "blocked loop",
        cost_usd=0.0,
        is_blocked=True,
        block_reason="100% loop match (fast-path cache)",
    )

    res = gov_mod.investigate_incident("noop-agent", window_minutes=60, thread_id="thread-noop-1")
    assert res["severity"] == "loop_storm"
    assert res["verifier_retries"] == 2
    assert res["interrupted"] is True


def test_governance_duplicate_approval_is_idempotent_without_double_mutation(monkeypatch):
    db = _wire_governance_db(monkeypatch)
    monkeypatch.delenv("OPERATOR_API_KEY", raising=False)
    _seed_policy(db, "dup-agent", budget_limit_usd=10.0)
    for _ in range(3):
        _seed_call(db, "dup-agent", "repeat call", cost_usd=0.20, is_blocked=False)

    upsert_calls = 0
    orig_upsert = db.upsert_policy

    def counting_upsert(*args, **kwargs):
        nonlocal upsert_calls
        upsert_calls += 1
        return orig_upsert(*args, **kwargs)

    monkeypatch.setattr(gov_mod.db_mod, "upsert_policy", counting_upsert)

    with TestClient(main_mod.app) as client:
        inv = client.post("/agents/investigate", json={"agent_id": "dup-agent", "window_minutes": 60}).json()
        tid = inv["thread_id"]

        first = client.post("/agents/approve", json={"thread_id": tid, "approved": True})
        assert first.status_code == 200
        assert first.json()["resolution_status"] == "approved"
        assert upsert_calls == 1

        second = client.post("/agents/approve", json={"thread_id": tid, "approved": True})
        assert second.status_code == 200
        assert second.json()["resolution_status"] == "already_resolved"
        assert upsert_calls == 1


def test_governance_tool_exception_and_empty_logs_degrade_gracefully(monkeypatch):
    db = _wire_governance_db(monkeypatch)
    _seed_policy(db, "empty-agent", budget_limit_usd=5.0)

    # Empty logs -> healthy_noop, no hallucinated proposal
    empty_res = gov_mod.investigate_incident("empty-agent", window_minutes=60)
    assert empty_res["severity"] == "healthy"
    assert empty_res["proposal"] is None
    assert empty_res["resolution_status"] == "healthy_noop"

    # Tool exception -> structured tool_error, no hang or crash
    def boom(*_args, **_kwargs):
        raise RuntimeError("Simulated DB timeout in tool")

    monkeypatch.setattr(tools_mod.db_mod, "get_all_calls", boom)
    err_res = gov_mod.investigate_incident("empty-agent", window_minutes=60)
    assert err_res["resolution_status"] == "tool_error"
    assert "Triage tool error" in err_res["summary"]
    assert err_res["proposal"] is None
