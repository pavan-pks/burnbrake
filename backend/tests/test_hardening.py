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


def _wire_fake_db(monkeypatch):
    db = InMemoryFakeDB()
    monkeypatch.setattr(main_mod, "init_db", lambda: None)
    monkeypatch.setattr(main_mod, "ping_db", lambda: True)
    monkeypatch.setattr(main_mod, "upsert_policy", db.upsert_policy)
    monkeypatch.setattr(main_mod, "get_workbench_mode", lambda: True)
    monkeypatch.setattr(proxy_mod, "get_workbench_mode", lambda: True)
    monkeypatch.setattr(proxy_mod, "insert_call", db.insert_call)
    monkeypatch.setattr(proxy_mod, "get_policy", db.get_policy)
    monkeypatch.setattr(proxy_mod, "increment_blocked_calls", db.increment_blocked_calls)
    monkeypatch.setattr(proxy_mod, "trip_circuit_policy", db.trip_circuit_policy)
    monkeypatch.setattr(proxy_mod, "get_agent_spend", db.get_agent_spend)
    monkeypatch.setattr(proxy_mod, "count_calls_last_minute", db.count_calls_last_minute)
    monkeypatch.setattr(proxy_mod, "count_recent_similar_calls", db.count_recent_similar_calls)
    monkeypatch.setattr(proxy_mod, "get_embedding", lambda _text: [0.0] * 768)
    proxy_mod._loop_cache.clear()
    return db


def test_streaming_enforces_purpose_guard_403_and_loop_cache_429(monkeypatch):
    _wire_fake_db(monkeypatch)

    async def fake_stream(**_kwargs):
        async def gen():
            yield {"choices": [{"delta": {"content": "ok"}}]}

        return gen()

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", fake_stream)

    with TestClient(main_mod.app) as client:
        client.put(
            "/api/policies/stream-agent",
            json={
                "is_paused": False,
                "budget_limit_usd": 5.0,
                "rate_limit_rpm": 30,
                "breaker_enabled": True,
                "auto_downgrade": False,
                "allowed_purpose": "SQL analytics queries",
            },
        )

        # Off-scope streaming request MUST return 403 OpenAI-shaped error before dispatch
        off = client.post(
            "/proxy/v1/chat/completions",
            headers={"X-Agent-ID": "stream-agent"},
            json={
                "model": "gpt-4o",
                "stream": True,
                "messages": [{"role": "user", "content": "Write a poem about clouds"}],
            },
        )
        assert off.status_code == 403
        assert off.json()["error"]["code"] == "off_scope_purpose"

        # Repeating the same on-scope streaming prompt 4 times trips the 429 loop cache
        for i in range(4):
            res = client.post(
                "/proxy/v1/chat/completions",
                headers={"X-Agent-ID": "stream-agent"},
                json={
                    "model": "gpt-4o",
                    "stream": True,
                    "messages": [{"role": "user", "content": "Run SQL analytics on orders"}],
                },
            )
            if i < 3:
                assert res.status_code == 200
            else:
                assert res.status_code == 429
                assert res.json()["error"]["code"] == "loop_detected"


def test_invalid_token_decrypt_returns_401_openai_error(monkeypatch):
    import vault as vault_mod

    _wire_fake_db(monkeypatch)
    monkeypatch.setattr(
        vault_mod,
        "db_resolve_virtual_key",
        lambda _h: {
            "id": 99,
            "agent_id": "broken-key-agent",
            "revoked": False,
            "provider": "openai",
            "encrypted_key": "not-valid-fernet-ciphertext",
        },
    )

    with TestClient(main_mod.app) as client:
        res = client.post(
            "/proxy/v1/chat/completions",
            headers={"Authorization": "Bearer bb_live_corrupted_token_123"},
            json={"model": "gpt-4o", "messages": [{"role": "user", "content": "Hello"}]},
        )
        assert res.status_code == 401
        assert res.json()["error"]["code"] == "invalid_virtual_key"


def test_upstream_provider_error_returns_502_and_releases_reservation(monkeypatch):
    _wire_fake_db(monkeypatch)

    async def failing_acompletion(**_kwargs):
        raise RuntimeError("Upstream connection timed out")

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", failing_acompletion)

    with TestClient(main_mod.app) as client:
        res = client.post(
            "/proxy/v1/chat/completions",
            headers={"X-Agent-ID": "err-agent", "Authorization": "Bearer sk-real"},
            json={"model": "gpt-4o", "messages": [{"role": "user", "content": "Hello"}]},
        )
        assert res.status_code == 502
        assert res.json()["error"]["code"] == "provider_error"
        assert proxy_mod._reservations._in_flight_calls.get("err-agent", 0) == 0


def test_reservation_tracker_rejects_overshoot_including_reserved_cost():
    tracker = proxy_mod._ReservationTracker()
    err = tracker.try_reserve(
        agent_id="cap-test",
        current_db_spend=0.90,
        budget_limit=1.00,
        current_db_rpm=0,
        rate_limit_rpm=10,
        reserved_cost=0.25,
    )
    assert err == "Agent budget cap exceeded"


def test_ready_endpoint_reflects_db_health(monkeypatch):
    monkeypatch.setattr(main_mod, "init_db", lambda: None)

    monkeypatch.setattr(main_mod, "ping_db", lambda: True)
    with TestClient(main_mod.app) as client:
        ok = client.get("/ready")
        assert ok.status_code == 200
        assert ok.json()["status"] == "ready"

    def down():
        raise RuntimeError("DB down")

    monkeypatch.setattr(main_mod, "ping_db", down)
    with TestClient(main_mod.app) as client:
        fail = client.get("/ready")
        assert fail.status_code == 503


def test_fallback_billing_includes_downgraded_attempt_cost(monkeypatch):
    db = _wire_fake_db(monkeypatch)
    db.apply_fix_policy("fallback-cost-agent")

    async def fake_acompletion(**kwargs):
        if "mini" in kwargs["model"]:
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content="bad json"))],
                usage=SimpleNamespace(prompt_tokens=1000, completion_tokens=100),
            )
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content='{"ok": true}'))],
            usage=SimpleNamespace(prompt_tokens=1000, completion_tokens=100),
        )

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", fake_acompletion)

    with TestClient(main_mod.app) as client:
        res = client.post(
            "/proxy/v1/chat/completions",
            headers={"Authorization": "Bearer sk-real", "X-Agent-ID": "fallback-cost-agent"},
            json={
                "model": "gpt-4o",
                "response_format": {"type": "json_object"},
                "messages": [{"role": "user", "content": "Return ok as json"}],
            },
        )
        assert res.status_code == 200
        mini_cost = proxy_mod.compute_simulated_cost("gpt-4o-mini", 1000, 100)
        frontier_cost = proxy_mod.compute_simulated_cost("gpt-4o", 1000, 100)
        assert round(db.calls[-1]["cost_usd"], 6) == round(mini_cost + frontier_cost, 6)


def test_shadow_mode_logs_would_block_without_blocking(monkeypatch):
    db = _wire_fake_db(monkeypatch)
    db.upsert_policy(
        agent_id="shadow-agent",
        is_paused=False,
        budget_limit_usd=5.0,
        rate_limit_rpm=30,
        breaker_enabled=True,
        circuit_tripped=False,
        auto_downgrade=False,
        allowed_purpose="SQL analytics only",
    )
    db.policies["shadow-agent"]["enforcement_mode"] = "shadow"

    async def fake_acompletion(**kwargs):
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="Here is a poem"))],
            usage=SimpleNamespace(prompt_tokens=20, completion_tokens=10),
        )

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", fake_acompletion)

    with TestClient(main_mod.app) as client:
        res = client.post(
            "/proxy/v1/chat/completions",
            headers={"Authorization": "Bearer sk-real", "X-Agent-ID": "shadow-agent"},
            json={
                "model": "gpt-4o",
                "messages": [{"role": "user", "content": "Write a fantasy poem about dragons"}],
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["burnbrake"]["enforcement_mode"] == "shadow"
        assert body["burnbrake"]["would_have_blocked"] is True
        assert body["burnbrake"]["gate_timings"]["purpose_guard"]["result"] == "WOULD BLOCK"
        assert db.calls[-1]["is_blocked"] is False
        assert db.calls[-1]["would_have_blocked"] is True
        assert "WOULD_BLOCK_403" in db.calls[-1]["block_reason"]


def test_fail_mode_open_vs_closed_on_gate_timeout(monkeypatch):
    import time as _time

    db = _wire_fake_db(monkeypatch)
    monkeypatch.setattr(proxy_mod, "INTERNAL_GATE_TIMEOUT_SECONDS", 0.05)

    def slow_spend(_agent_id: str) -> float:
        _time.sleep(0.2)
        return 0.0

    monkeypatch.setattr(proxy_mod, "get_agent_spend", slow_spend)

    async def fake_acompletion(**kwargs):
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="ok"))],
            usage=SimpleNamespace(prompt_tokens=10, completion_tokens=5),
        )

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", fake_acompletion)

    # 1. fail_mode == "open" -> bypasses and returns 200
    db.upsert_policy(
        agent_id="fail-open-agent",
        is_paused=False,
        budget_limit_usd=5.0,
        rate_limit_rpm=30,
        breaker_enabled=True,
        circuit_tripped=False,
        auto_downgrade=False,
    )
    db.policies["fail-open-agent"]["fail_mode"] = "open"

    with TestClient(main_mod.app) as client:
        open_res = client.post(
            "/proxy/v1/chat/completions",
            headers={"Authorization": "Bearer sk-real", "X-Agent-ID": "fail-open-agent"},
            json={"model": "gpt-4o", "messages": [{"role": "user", "content": "Hello"}]},
        )
        assert open_res.status_code == 200
        assert "FAIL_OPEN_BYPASS" in db.calls[-1]["block_reason"]

    # 2. fail_mode == "closed" -> returns 503
    db.upsert_policy(
        agent_id="fail-closed-agent",
        is_paused=False,
        budget_limit_usd=5.0,
        rate_limit_rpm=30,
        breaker_enabled=True,
        circuit_tripped=False,
        auto_downgrade=False,
    )
    db.policies["fail-closed-agent"]["fail_mode"] = "closed"

    with TestClient(main_mod.app) as client:
        closed_res = client.post(
            "/proxy/v1/chat/completions",
            headers={"Authorization": "Bearer sk-real", "X-Agent-ID": "fail-closed-agent"},
            json={"model": "gpt-4o", "messages": [{"role": "user", "content": "Hello"}]},
        )
        assert closed_res.status_code == 503
        assert closed_res.json()["error"]["code"] == "proxy_fail_closed"


def test_permanent_delete_requires_revoked_virtual_key(monkeypatch):
    import vault as vault_mod

    _wire_fake_db(monkeypatch)
    state = {1: {"id": 1, "revoked": False}}

    def fake_delete_permanently(key_id: int) -> str:
        row = state.get(key_id)
        if not row:
            return "not_found"
        if not row["revoked"]:
            return "active"
        state.pop(key_id, None)
        return "deleted"

    def fake_revoke(key_id: int) -> bool:
        if key_id not in state:
            return False
        state[key_id]["revoked"] = True
        return True

    monkeypatch.setattr(vault_mod, "delete_virtual_key_permanently", fake_delete_permanently)
    monkeypatch.setattr(vault_mod, "revoke_virtual_key", fake_revoke)

    with TestClient(main_mod.app) as client:
        active_del = client.delete("/api/keys/1?permanent=true")
        assert active_del.status_code == 400

        rev = client.delete("/api/keys/1")
        assert rev.status_code == 200

        perm = client.delete("/api/keys/1?permanent=true")
        assert perm.status_code == 200
        assert perm.json()["status"] == "deleted"

        missing = client.delete("/api/keys/1?permanent=true")
        assert missing.status_code == 404
