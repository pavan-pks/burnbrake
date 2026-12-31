import sys
from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import main as main_mod
import proxy as proxy_mod
from tests.test_invariants import InMemoryFakeDB


def test_per_model_pricing_uses_accurate_rates():
    gpt4o_cost = proxy_mod.compute_simulated_cost("gpt-4o", 1_000_000, 1_000_000)
    sonnet_cost = proxy_mod.compute_simulated_cost("claude-3-5-sonnet", 1_000_000, 1_000_000)
    haiku_cost = proxy_mod.compute_simulated_cost("claude-3-5-haiku", 1_000_000, 1_000_000)
    mini_cost = proxy_mod.compute_simulated_cost("gpt-4o-mini", 1_000_000, 1_000_000)

    assert gpt4o_cost == 12.5
    assert sonnet_cost == 18.0
    assert haiku_cost == 4.8
    assert mini_cost == 0.75


def test_downgraded_invalid_json_automatically_retries_frontier(monkeypatch):
    db = InMemoryFakeDB()
    monkeypatch.setattr(main_mod, "init_db", lambda: None)
    monkeypatch.setattr(main_mod, "upsert_policy", db.upsert_policy)
    monkeypatch.setattr(main_mod, "get_workbench_mode", lambda: True)
    monkeypatch.setattr(proxy_mod, "get_workbench_mode", lambda: True)
    monkeypatch.setattr(proxy_mod, "insert_call", db.insert_call)
    monkeypatch.setattr(proxy_mod, "get_policy", db.get_policy)
    monkeypatch.setattr(proxy_mod, "get_agent_spend", db.get_agent_spend)
    monkeypatch.setattr(proxy_mod, "count_calls_last_minute", db.count_calls_last_minute)
    monkeypatch.setattr(proxy_mod, "count_recent_similar_calls", db.count_recent_similar_calls)
    monkeypatch.setattr(proxy_mod, "get_embedding", lambda _text: [0.3] * 768)
    proxy_mod._loop_cache.clear()

    db.apply_fix_policy("json-agent")
    called_models = []

    async def fake_acompletion(**kwargs):
        called_models.append(kwargs["model"])
        if "mini" in kwargs["model"]:
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content="not valid json at all"))],
                usage=SimpleNamespace(prompt_tokens=20, completion_tokens=10),
            )
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content='{"status": "ok"}'))],
            usage=SimpleNamespace(prompt_tokens=20, completion_tokens=12),
        )

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", fake_acompletion)

    with TestClient(main_mod.app) as client:
        res = client.post(
            "/proxy/v1/chat/completions",
            headers={"Authorization": "Bearer sk-real", "X-Agent-ID": "json-agent"},
            json={
                "model": "gpt-4o",
                "response_format": {"type": "json_object"},
                "messages": [{"role": "user", "content": "Return status ok as json"}],
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert called_models == ["gpt-4o-mini", "gpt-4o"]
        assert body["model"] == "gpt-4o"
        assert body["choices"][0]["message"]["content"] == '{"status": "ok"}'
        assert body["burnbrake"]["fallback_triggered"] is True


def test_groq_pricing_downgrade_and_audit_model_selection(monkeypatch):
    from agents.model_router import select_audit_model

    instant_cost = proxy_mod.compute_simulated_cost("llama-3.1-8b-instant", 1_000_000, 1_000_000)
    versatile_cost = proxy_mod.compute_simulated_cost("llama-3.3-70b-versatile", 1_000_000, 1_000_000)
    assert round(instant_cost, 4) == 0.13
    assert round(versatile_cost, 4) == 1.38
    assert proxy_mod._downgraded_model_for_key("llama-3.3-70b-versatile", "gsk_test_123") == "groq/llama-3.1-8b-instant"

    monkeypatch.delenv("AUDIT_LLM_MODEL", raising=False)
    monkeypatch.setenv("GROQ_API_KEY", "gsk_live_abc")
    assert select_audit_model() == "groq/llama-3.1-8b-instant"

    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    assert select_audit_model() == "gemini/gemini-3.5-flash-lite"
