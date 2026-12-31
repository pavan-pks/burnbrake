import asyncio
import json
import math
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import agents.model_router as model_router_mod
import agents.redundancy_detector as redundancy_mod
import agents.report_generator as report_mod
import main as main_mod
import proxy as proxy_mod


class InMemoryFakeDB:
    """In-memory relational + cosine-vector store for offline invariant testing."""

    def __init__(self) -> None:
        self.calls: list[dict] = []
        self.policies: dict[str, dict] = {}
        self.reports: list[dict] = []
        self._next_id = 1

    @staticmethod
    def _cosine(a: list[float], b: list[float]) -> float:
        dot = sum(x * y for x, y in zip(a, b))
        na = math.sqrt(sum(x * x for x in a))
        nb = math.sqrt(sum(y * y for y in b))
        if na == 0.0 or nb == 0.0:
            return 0.0
        return dot / (na * nb)

    def insert_call(self, call_data: dict) -> int:
        cid = self._next_id
        self._next_id += 1
        row = {
            "id": cid,
            "run_id": call_data.get("run_id") or "live",
            "agent_id": call_data["agent_id"],
            "task_id": call_data.get("task_id") or "",
            "prompt": call_data["prompt"],
            "response": call_data.get("response") or "",
            "model": call_data["model"],
            "requested_model": call_data.get("requested_model") or call_data["model"],
            "served_model": call_data.get("served_model") or call_data["model"],
            "pricing_simulated": bool(call_data.get("pricing_simulated", True)),
            "tokens_in": int(call_data.get("tokens_in", 0)),
            "tokens_out": int(call_data.get("tokens_out", 0)),
            "cost_usd": float(call_data.get("cost_usd", 0.0)),
            "unprotected_cost_usd": float(
                call_data.get(
                    "unprotected_cost_usd",
                    float(call_data.get("cost_usd", 0.0)) + float(call_data.get("saved_usd", 0.0)),
                )
            ),
            "saved_usd": float(call_data.get("saved_usd", 0.0)),
            "is_blocked": bool(call_data.get("is_blocked", False)),
            "block_reason": str(call_data.get("block_reason") or ""),
            "would_have_blocked": bool(call_data.get("would_have_blocked", False)),
            "gate_timings": call_data.get("gate_timings"),
            "latency_ms": int(call_data.get("latency_ms", 0)),
            "embedding": call_data.get("embedding"),
            "timestamp": call_data.get("timestamp") or "2026-12-05T12:00:00+00:00",
            "completion_state": str(call_data.get("completion_state") or "completed"),
        }
        self.calls.append(row)
        return cid

    def get_policy(self, agent_id: str) -> dict:
        if agent_id not in self.policies:
            return {
                "agent_id": agent_id,
                "run_id": "live",
                "is_paused": False,
                "budget_limit_usd": 1.0,
                "rate_limit_rpm": 30,
                "breaker_enabled": True,
                "circuit_tripped": False,
                "circuit_open": False,
                "auto_downgrade": False,
                "blocked_calls": 0,
                "allowed_purpose": "",
                "enforcement_mode": "enforce",
                "fail_mode": "open",
            }
        return dict(self.policies[agent_id])

    def upsert_policy(
        self,
        agent_id: str,
        is_paused: bool,
        budget_limit_usd: float,
        rate_limit_rpm: int,
        breaker_enabled: bool,
        circuit_tripped,
        auto_downgrade: bool,
        run_id: str = "live",
        allowed_purpose=None,
        enforcement_mode: str = "enforce",
        fail_mode: str = "open",
    ) -> dict:
        existing = self.get_policy(agent_id)
        tripped = True if existing["circuit_tripped"] else bool(circuit_tripped)
        self.policies[agent_id] = {
            "agent_id": agent_id,
            "run_id": run_id,
            "is_paused": bool(is_paused),
            "budget_limit_usd": float(budget_limit_usd),
            "rate_limit_rpm": int(rate_limit_rpm),
            "breaker_enabled": bool(breaker_enabled),
            "circuit_tripped": tripped,
            "circuit_open": tripped,
            "auto_downgrade": bool(auto_downgrade),
            "blocked_calls": existing["blocked_calls"],
            "allowed_purpose": (
                existing.get("allowed_purpose", "")
                if allowed_purpose is None
                else str(allowed_purpose).strip()
            ),
            "enforcement_mode": enforcement_mode if enforcement_mode in ("enforce", "shadow") else "enforce",
            "fail_mode": fail_mode if fail_mode in ("open", "closed") else "open",
        }
        return dict(self.policies[agent_id])

    def trip_circuit_policy(self, agent_id: str, run_id: str = "live") -> None:
        p = self.get_policy(agent_id)
        p["circuit_tripped"] = True
        p["circuit_open"] = True
        p["run_id"] = run_id
        self.policies[agent_id] = p

    def reset_policy(self, agent_id: str, run_id: str = "live") -> None:
        p = self.get_policy(agent_id)
        p["is_paused"] = False
        p["auto_downgrade"] = False
        p["circuit_tripped"] = False
        p["circuit_open"] = False
        p["run_id"] = run_id
        self.policies[agent_id] = p

    def apply_fix_policy(self, agent_id: str, run_id: str = "live") -> None:
        p = self.get_policy(agent_id)
        p["auto_downgrade"] = True
        p["circuit_tripped"] = False
        p["circuit_open"] = False
        p["run_id"] = run_id
        self.policies[agent_id] = p

    def increment_blocked_calls(self, agent_id: str, run_id: str = "live") -> None:
        p = self.get_policy(agent_id)
        p["blocked_calls"] += 1
        p["run_id"] = run_id
        self.policies[agent_id] = p

    def get_agent_spend(self, agent_id: str) -> float:
        return sum(c["cost_usd"] for c in self.calls if c["agent_id"] == agent_id)

    @staticmethod
    def _within_window(ts_raw, ref_raw, seconds: int) -> bool:
        from datetime import datetime, timezone

        if not ts_raw:
            return True
        try:
            ts = datetime.fromisoformat(str(ts_raw).replace("Z", "+00:00"))
            ref = (
                datetime.fromisoformat(str(ref_raw).replace("Z", "+00:00"))
                if ref_raw
                else datetime.now(timezone.utc)
            )
            delta = (ref - ts).total_seconds()
            return 0 <= delta <= seconds
        except Exception:
            return True

    def count_calls_last_minute(self, agent_id: str, reference_timestamp=None) -> int:
        return sum(
            1
            for c in self.calls
            if c["agent_id"] == agent_id
            and not c["is_blocked"]
            and self._within_window(c.get("timestamp"), reference_timestamp, 60)
        )

    def count_recent_similar_calls(
        self, agent_id: str, embedding: list[float], minutes: int = 5, reference_timestamp=None
    ) -> int:
        if not embedding:
            return 0
        window_s = max(1, int(minutes)) * 60
        cnt = 0
        for c in self.calls:
            if (
                c["agent_id"] == agent_id
                and not c["is_blocked"]
                and (c.get("completion_state") or "completed") == "completed"
                and c["embedding"]
                and self._within_window(c.get("timestamp"), reference_timestamp, window_s)
            ):
                if self._cosine(c["embedding"], embedding) > 0.92:
                    cnt += 1
        return cnt

    def get_redundant_pairs(self, agent_id: str, lookback_hours: int = 24) -> list[dict]:
        agent_calls = [
            c
            for c in self.calls
            if c["agent_id"] == agent_id and not c["is_blocked"] and c["embedding"]
        ]
        best_by_b: dict[int, dict] = {}
        for i in range(len(agent_calls)):
            for j in range(i + 1, len(agent_calls)):
                a, b = agent_calls[i], agent_calls[j]
                sim = self._cosine(a["embedding"], b["embedding"])
                if sim > 0.92:
                    prev = best_by_b.get(b["id"])
                    if prev is None or sim > prev["similarity_score"]:
                        best_by_b[b["id"]] = {
                            "call_id_1": a["id"],
                            "call_id_2": b["id"],
                            "similarity_score": round(sim, 4),
                            "wasted_usd": b["cost_usd"],
                        }
        return list(best_by_b.values())

    def get_calls_for_agent(self, agent_id: str, lookback_hours: int = 24) -> list[dict]:
        return [c for c in reversed(self.calls) if c["agent_id"] == agent_id]

    def save_report(self, agent_id: str, markdown: str, total_waste_usd: float, total_overspend_usd: float, grand_total_usd: float, run_id: str = "live") -> int:
        self.reports.append(
            {
                "id": len(self.reports) + 1,
                "run_id": run_id,
                "agent_id": agent_id,
                "markdown": markdown,
                "total_waste_usd": total_waste_usd,
                "total_overspend_usd": total_overspend_usd,
                "grand_total_usd": grand_total_usd,
            }
        )
        return len(self.reports)

    def reset_demo_data(self) -> None:
        self.calls = [c for c in self.calls if c["run_id"] == "live"]
        self.reports = [r for r in self.reports if r["run_id"] == "live"]
        self.policies = {k: v for k, v in self.policies.items() if v["run_id"] == "live"}


@pytest.fixture
def fake_db(monkeypatch):
    proxy_mod._loop_cache.clear()
    db = InMemoryFakeDB()
    monkeypatch.setattr(main_mod, "init_db", lambda: None)
    monkeypatch.setattr(main_mod, "upsert_policy", db.upsert_policy)
    monkeypatch.setattr(main_mod, "reset_policy", db.reset_policy)
    monkeypatch.setattr(main_mod, "apply_fix_policy", db.apply_fix_policy)
    monkeypatch.setattr(main_mod, "reset_demo_data", db.reset_demo_data)

    workbench_state = {"enabled": True}
    monkeypatch.setattr(main_mod, "get_workbench_mode", lambda: workbench_state["enabled"])
    monkeypatch.setattr(
        main_mod,
        "set_workbench_mode",
        lambda val: workbench_state.__setitem__("enabled", bool(val)) or workbench_state["enabled"],
    )
    monkeypatch.setattr(proxy_mod, "get_workbench_mode", lambda: workbench_state["enabled"])

    monkeypatch.setattr(proxy_mod, "insert_call", db.insert_call)
    monkeypatch.setattr(proxy_mod, "get_policy", db.get_policy)
    monkeypatch.setattr(proxy_mod, "trip_circuit_policy", db.trip_circuit_policy)
    monkeypatch.setattr(proxy_mod, "increment_blocked_calls", db.increment_blocked_calls)
    monkeypatch.setattr(proxy_mod, "get_agent_spend", db.get_agent_spend)
    monkeypatch.setattr(proxy_mod, "count_calls_last_minute", db.count_calls_last_minute)
    monkeypatch.setattr(proxy_mod, "count_recent_similar_calls", db.count_recent_similar_calls)

    monkeypatch.setattr(redundancy_mod, "get_redundant_pairs", db.get_redundant_pairs)
    monkeypatch.setattr(redundancy_mod, "get_calls_for_agent", db.get_calls_for_agent)
    monkeypatch.setattr(model_router_mod, "get_calls_for_agent", db.get_calls_for_agent)
    monkeypatch.setattr(report_mod, "save_report", db.save_report)
    return db


def test_5_in_5m_circuit_breaker_allows_3_and_blocks_2(fake_db):
    from victim_agent import run_victim_simulation

    result = asyncio.run(run_victim_simulation(speed="Instant"))
    assert result["status"] == "completed"
    assert result["run_id"].startswith("demo-")
    # 19 total workload steps: 14 non-loop + 3 research-bot allowed = 17 allowed; 2 research-bot blocked
    assert result["allowed"] == 17
    assert result["blocked"] == 2
    assert result["failed"] == 0
    assert fake_db.get_policy("research-bot")["circuit_tripped"] is True


def test_workbench_off_bypasses_guardrails_and_bills_unprotected(fake_db, monkeypatch):
    from events import broker
    from victim_agent import run_victim_simulation

    q = broker.subscribe()
    try:
        with TestClient(main_mod.app) as client:
            res = client.post("/api/workbench/mode", json={"enabled": False})
            assert res.status_code == 200 and res.json()["enabled"] is False

        result = asyncio.run(run_victim_simulation(speed="Instant"))
        assert result["allowed"] == 19
        assert result["blocked"] == 0
        assert all(c["saved_usd"] == 0.0 for c in fake_db.calls)
        assert all(c["cost_usd"] == c["unprotected_cost_usd"] for c in fake_db.calls)
        assert not q.empty()
    finally:
        broker.unsubscribe(q)


def test_policy_roundtrip_never_clears_circuit_tripped(fake_db):
    fake_db.trip_circuit_policy("research-bot")
    with TestClient(main_mod.app) as client:
        res = client.put(
            "/api/policies/research-bot",
            json={
                "is_paused": False,
                "budget_limit_usd": 2.5,
                "rate_limit_rpm": 20,
                "breaker_enabled": True,
                "circuit_tripped": False,
                "auto_downgrade": True,
            },
        )
        assert res.status_code == 200
        data = res.json()
        assert data["circuit_tripped"] is True
        assert data["budget_limit_usd"] == 2.5
        assert data["auto_downgrade"] is True

        # Only explicit reset clears circuit_tripped
        reset_res = client.post("/api/policies/research-bot/reset")
        assert reset_res.status_code == 200
        assert fake_db.get_policy("research-bot")["circuit_tripped"] is False


def test_audit_recoverable_usd_never_exceeds_total_spend(fake_db, monkeypatch):
    from victim_agent import run_victim_simulation

    asyncio.run(run_victim_simulation(speed="Instant"))

    def fake_completion(**kwargs):
        prompt = kwargs["messages"][0]["content"]
        if "Rate the reasoning complexity" in prompt:
            # Mark all candidate calls as complexity 1 (trivial)
            payload_start = prompt.find("[")
            items = json.loads(prompt[payload_start:])
            scored = [{"call_id": it["call_id"], "complexity": 1} for it in items]
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps(scored)))]
            )
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="# Autopsy Report"))]
        )

    monkeypatch.setattr(model_router_mod.litellm, "completion", fake_completion)
    monkeypatch.setattr(report_mod.litellm, "completion", fake_completion)

    with TestClient(main_mod.app) as client:
        audit_res = client.post("/api/audit", json={"agent_id": "research-bot", "lookback_hours": 24})
        assert audit_res.status_code == 200
        body = audit_res.json()
        total_spend = fake_db.get_agent_spend("research-bot")
        recoverable = body["report_output"]["grand_total_usd"]
        assert recoverable <= round(total_spend, 6) + 1e-6
        # Duplicate-flagged calls (2nd & 3rd) must not also be counted in router_output
        dup_ids = {
            f["call_id_2"]
            for f in body["redundancy_output"]["flags"]
            if f["call_id_1"] != f["call_id_2"]
        }
        router_ids = {f["call_id"] for f in body["router_output"]["flags"]}
        assert dup_ids.isdisjoint(router_ids)


def test_demo_reset_isolates_live_runs_and_enforces_operator_key(fake_db, monkeypatch):
    fake_db.insert_call(
        {
            "run_id": "live",
            "agent_id": "prod-agent",
            "prompt": "hello",
            "model": "gpt-4o",
            "cost_usd": 0.01,
        }
    )
    fake_db.insert_call(
        {
            "run_id": "demo-12345678",
            "agent_id": "research-bot",
            "prompt": "loop",
            "model": "gpt-4o",
            "cost_usd": 0.01,
        }
    )

    monkeypatch.setenv("OPERATOR_API_KEY", "super-secret-op-key")
    with TestClient(main_mod.app) as client:
        unauth = client.post("/api/demo/reset")
        assert unauth.status_code == 401

        auth = client.post(
            "/api/demo/reset", headers={"X-Operator-Key": "super-secret-op-key"}
        )
        assert auth.status_code == 200
        assert len(fake_db.calls) == 1
        assert fake_db.calls[0]["run_id"] == "live"


def test_real_world_openai_passthrough_with_tools_and_downgrade(fake_db, monkeypatch):
    captured = {}

    async def fake_acompletion(**kwargs):
        captured.update(kwargs)
        return SimpleNamespace(
            choices=[
                SimpleNamespace(
                    message=SimpleNamespace(
                        content="",
                        tool_calls=[
                            {
                                "id": "call_1",
                                "type": "function",
                                "function": {"name": "get_weather", "arguments": '{"city":"NYC"}'},
                            }
                        ],
                    )
                )
            ],
            usage=SimpleNamespace(prompt_tokens=20, completion_tokens=15),
        )

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", fake_acompletion)
    monkeypatch.setattr(proxy_mod, "get_embedding", lambda _text: [0.1] * 768)

    fake_db.apply_fix_policy("real-agent")

    with TestClient(main_mod.app) as client:
        res = client.post(
            "/proxy/v1/chat/completions",
            headers={
                "Authorization": "Bearer sk-real-openai-key",
                "X-Agent-ID": "real-agent",
            },
            json={
                "model": "gpt-4o",
                "temperature": 0.2,
                "tools": [{"type": "function", "function": {"name": "get_weather"}}],
                "messages": [{"role": "user", "content": "Weather in NYC?"}],
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["object"] == "chat.completion"
        assert body["model"] == "gpt-4o-mini"
        assert body["choices"][0]["message"]["tool_calls"][0]["id"] == "call_1"
        assert captured["api_key"] == "sk-real-openai-key"
        assert captured["model"] == "gpt-4o-mini"
        assert captured["tools"][0]["function"]["name"] == "get_weather"


def test_policy_rejects_negative_budget_and_zero_rpm(fake_db):
    with TestClient(main_mod.app) as client:
        bad_budget = client.put(
            "/api/policies/test-bot",
            json={"budget_limit_usd": -5.0, "rate_limit_rpm": 30},
        )
        assert bad_budget.status_code == 422

        bad_rpm = client.put(
            "/api/policies/test-bot",
            json={"budget_limit_usd": 1.0, "rate_limit_rpm": 0},
        )
        assert bad_rpm.status_code == 422


def test_inline_complexity_router_preserves_frontier_for_complex_prompts(fake_db, monkeypatch):
    async def fake_acompletion(**kwargs):
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="done"))],
            usage=SimpleNamespace(prompt_tokens=30, completion_tokens=20),
        )

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", fake_acompletion)
    monkeypatch.setattr(proxy_mod, "get_embedding", lambda _text: [0.2] * 768)
    fake_db.apply_fix_policy("complex-agent")

    with TestClient(main_mod.app) as client:
        res = client.post(
            "/proxy/v1/chat/completions",
            headers={"Authorization": "Bearer sk-real", "X-Agent-ID": "complex-agent"},
            json={
                "model": "gpt-4o",
                "messages": [
                    {
                        "role": "user",
                        "content": "Run a full security audit and formal proof across our distributed state machine.",
                    }
                ],
            },
        )
        assert res.status_code == 200
        assert res.json()["model"] == "gpt-4o"


def test_fast_path_loop_cache_blocks_4th_repeat_without_embedding(fake_db, monkeypatch):
    async def fake_acompletion(**kwargs):
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="ok"))],
            usage=SimpleNamespace(prompt_tokens=10, completion_tokens=10),
        )

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", fake_acompletion)
    monkeypatch.setattr(proxy_mod, "get_embedding", lambda _text: [0.0] * 768)

    with TestClient(main_mod.app) as client:
        statuses = []
        for _ in range(4):
            r = client.post(
                "/proxy/v1/chat/completions",
                headers={"X-Agent-ID": "fast-loop-bot"},
                json={"model": "gpt-4o", "messages": [{"role": "user", "content": "same exact prompt"}]},
            )
            statuses.append(r.status_code)
        assert statuses == [200, 200, 200, 429]


def test_concurrent_reservations_prevent_budget_overshoot():
    from concurrent.futures import ThreadPoolExecutor

    tracker = proxy_mod._ReservationTracker()
    results = []

    def _attempt(_i: int):
        return tracker.try_reserve(
            agent_id="burst-agent",
            current_db_spend=0.0,
            budget_limit=0.01,
            current_db_rpm=0,
            rate_limit_rpm=100,
            reserved_cost=0.004,
        )

    with ThreadPoolExecutor(max_workers=12) as pool:
        results = list(pool.map(_attempt, range(12)))

    allowed = sum(1 for r in results if r is None)
    rejected = sum(1 for r in results if r is not None)
    # 0.004 * 2 = 0.008 <= 0.01; 3rd (0.012 > 0.01) is rejected so bursts cannot overshoot cap
    assert allowed == 2
    assert rejected == 10



