"""True closed-loop end-to-end test: Proxy burst -> LangGraph investigate -> Approve -> Immediate enforcement."""

from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import agents.governance_graph as gov_mod
import agents.tools as tools_mod
import main as main_mod
import proxy as proxy_mod
from tests.test_hardening import _wire_fake_db


def test_closed_loop_proxy_to_governance_approval_and_reenforcement(monkeypatch):
    db = _wire_fake_db(monkeypatch)
    monkeypatch.delenv("OPERATOR_API_KEY", raising=False)
    monkeypatch.setattr(tools_mod.db_mod, "get_all_calls", lambda limit=200: list(reversed(db.calls))[:limit])
    monkeypatch.setattr(tools_mod.db_mod, "get_all_agents", lambda: [db.get_policy(a) for a in db.policies])
    monkeypatch.setattr(gov_mod.db_mod, "get_all_calls", lambda limit=200: list(reversed(db.calls))[:limit])
    monkeypatch.setattr(gov_mod.db_mod, "get_all_agents", lambda: [db.get_policy(a) for a in db.policies])
    monkeypatch.setattr(gov_mod.db_mod, "get_policy", db.get_policy)
    monkeypatch.setattr(gov_mod.db_mod, "upsert_policy", db.upsert_policy)

    async def fake_acompletion(**kwargs):
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="ok"))],
            usage=SimpleNamespace(prompt_tokens=100, completion_tokens=500),
        )

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", fake_acompletion)

    agent_id = "closed-loop-agent"
    with TestClient(main_mod.app) as client:
        # 1. Seed agent with a loose $10.00 cap and breaker disabled initially so spend accumulates
        client.put(
            f"/api/policies/{agent_id}",
            json={
                "is_paused": False,
                "budget_limit_usd": 10.0,
                "rate_limit_rpm": 100,
                "breaker_enabled": False,
                "auto_downgrade": False,
                "allowed_purpose": "",
            },
        )
        for _ in range(4):
            r = client.post(
                "/proxy/v1/chat/completions",
                headers={"Authorization": "Bearer sk-e2e", "X-Agent-ID": agent_id},
                json={"model": "gpt-4o", "messages": [{"role": "user", "content": "Repeat loop query"}]},
            )
            assert r.status_code == 200

        # 2. Investigate via LangGraph -> classifies loop_storm & pauses at interrupt()
        inv = client.post("/agents/investigate", json={"agent_id": agent_id, "window_minutes": 60})
        assert inv.status_code == 200
        inv_body = inv.json()
        assert inv_body["severity"] == "loop_storm"
        assert inv_body["interrupted"] is True
        assert inv_body["proposal"] is not None
        proposed_cap = inv_body["proposal"]["proposed_budget_cap_usd"]
        assert proposed_cap < 10.0

        # 3. Approve patch -> agent_policies updated immediately without restart
        app_res = client.post(
            "/agents/approve",
            json={"thread_id": inv_body["thread_id"], "approved": True, "feedback": "Apply tighter cap"},
        )
        assert app_res.status_code == 200
        assert app_res.json()["approved"] is True
        assert db.get_policy(agent_id)["budget_limit_usd"] == proposed_cap

        # 4. Re-send prompt through proxy -> immediately blocked with HTTP 429 under new tighter cap
        blocked = client.post(
            "/proxy/v1/chat/completions",
            headers={"Authorization": "Bearer sk-e2e", "X-Agent-ID": agent_id},
            json={"model": "gpt-4o", "messages": [{"role": "user", "content": "Repeat loop query"}]},
        )
        assert blocked.status_code == 429
