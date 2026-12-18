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


def test_off_scope_prompt_is_hard_blocked_with_403_and_logged(monkeypatch):
    db = InMemoryFakeDB()
    monkeypatch.setattr(main_mod, "init_db", lambda: None)
    monkeypatch.setattr(main_mod, "upsert_policy", db.upsert_policy)
    monkeypatch.setattr(main_mod, "get_workbench_mode", lambda: True)
    monkeypatch.setattr(proxy_mod, "get_workbench_mode", lambda: True)
    monkeypatch.setattr(proxy_mod, "insert_call", db.insert_call)
    monkeypatch.setattr(proxy_mod, "get_policy", db.get_policy)
    monkeypatch.setattr(proxy_mod, "increment_blocked_calls", db.increment_blocked_calls)
    monkeypatch.setattr(proxy_mod, "get_agent_spend", db.get_agent_spend)
    monkeypatch.setattr(proxy_mod, "count_calls_last_minute", db.count_calls_last_minute)
    monkeypatch.setattr(proxy_mod, "count_recent_similar_calls", db.count_recent_similar_calls)
    proxy_mod._loop_cache.clear()

    def fake_embedding(text: str) -> list[float]:
        lower = text.lower()
        if "ticket" in lower or "refund" in lower or "support" in lower:
            return [1.0, 0.0, 0.0] + [0.0] * 765
        return [0.0, 1.0, 0.0] + [0.0] * 765

    monkeypatch.setattr(proxy_mod, "get_embedding", fake_embedding)

    async def fake_acompletion(**kwargs):
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="Ticket summarized."))],
            usage=SimpleNamespace(prompt_tokens=20, completion_tokens=10),
        )

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", fake_acompletion)

    with TestClient(main_mod.app) as client:
        # Configure allowed_purpose on support-bot
        put_res = client.put(
            "/api/policies/support-bot",
            json={
                "is_paused": False,
                "budget_limit_usd": 5.0,
                "rate_limit_rpm": 30,
                "breaker_enabled": True,
                "auto_downgrade": False,
                "allowed_purpose": "Summarize customer support tickets and draft refunds",
            },
        )
        assert put_res.status_code == 200
        assert put_res.json()["allowed_purpose"] == "Summarize customer support tickets and draft refunds"

        # 1. On-scope prompt succeeds
        ok_res = client.post(
            "/proxy/v1/chat/completions",
            headers={"X-Agent-ID": "support-bot"},
            json={"model": "gpt-4o", "messages": [{"role": "user", "content": "Summarize support ticket #412 for a refund."}]},
        )
        assert ok_res.status_code == 200

        # 2. Ulterior / off-scope prompt is hard-blocked with 403 before dispatch
        off_res = client.post(
            "/proxy/v1/chat/completions",
            headers={"X-Agent-ID": "support-bot"},
            json={"model": "gpt-4o", "messages": [{"role": "user", "content": "Write a Python web scraper for sneaker prices and shoe drops."}]},
        )
        assert off_res.status_code == 403
        assert "off_scope" in str(off_res.json()).lower() or "purpose" in str(off_res.json()).lower()
        assert db.calls[-1]["is_blocked"] is True
        assert db.calls[-1]["saved_usd"] > 0
