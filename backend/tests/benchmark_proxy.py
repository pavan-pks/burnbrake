"""Reproducible in-process benchmark for BurnBrake inline firewall latency and savings.

Measures actual FastAPI + proxy_engine overhead using InMemoryFakeDB and a stubbed
upstream LiteLLM provider so results are deterministic without external API keys.
"""

from __future__ import annotations

import math
import statistics
import sys
import time
from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import main as main_mod
import proxy as proxy_mod
from tests.test_invariants import InMemoryFakeDB


def _percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = min(len(sorted_vals) - 1, math.ceil((pct / 100.0) * len(sorted_vals)) - 1)
    return sorted_vals[max(0, idx)]


def run_benchmark(loop_requests: int = 30, downgrade_requests: int = 20) -> dict:
    fake_db = InMemoryFakeDB()

    main_mod.init_db = lambda: None
    main_mod.upsert_policy = fake_db.upsert_policy
    main_mod.reset_policy = fake_db.reset_policy
    main_mod.apply_fix_policy = fake_db.apply_fix_policy
    main_mod.reset_demo_data = fake_db.reset_demo_data
    main_mod.get_workbench_mode = lambda: True
    main_mod.set_workbench_mode = lambda val: bool(val)

    proxy_mod.get_workbench_mode = lambda: True
    proxy_mod.insert_call = fake_db.insert_call
    proxy_mod.get_policy = fake_db.get_policy
    proxy_mod.trip_circuit_policy = fake_db.trip_circuit_policy
    proxy_mod.increment_blocked_calls = fake_db.increment_blocked_calls
    proxy_mod.get_agent_spend = fake_db.get_agent_spend
    proxy_mod.count_calls_last_minute = fake_db.count_calls_last_minute
    proxy_mod.count_recent_similar_calls = fake_db.count_recent_similar_calls

    async def _fast_embedding(text: str) -> list[float]:
        seed = sum(ord(ch) for ch in text) % 97
        vec = [0.0] * 8
        vec[seed % 8] = 1.0
        return vec

    async def _fast_litellm(**kwargs):
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="ok"))],
            usage=SimpleNamespace(prompt_tokens=600, completion_tokens=150),
        )

    proxy_mod.generate_embedding = _fast_embedding
    proxy_mod.litellm.acompletion = _fast_litellm

    client = TestClient(main_mod.app)

    client.put(
        "/api/policies/bench-loop-bot",
        json={
            "is_paused": False,
            "budget_limit_usd": 50.0,
            "rate_limit_rpm": 500,
            "breaker_enabled": True,
            "auto_downgrade": False,
        },
    )
    client.put(
        "/api/policies/bench-downgrade-bot",
        json={
            "is_paused": False,
            "budget_limit_usd": 50.0,
            "rate_limit_rpm": 500,
            "breaker_enabled": False,
            "auto_downgrade": True,
        },
    )

    blocked_latencies_ms: list[float] = []
    downgraded_latencies_ms: list[float] = []
    blocked_count = 0

    for _ in range(loop_requests):
        t0 = time.perf_counter()
        resp = client.post(
            "/proxy/v1/chat/completions",
            headers={
                "X-Agent-ID": "bench-loop-bot",
                "Authorization": "Bearer bench-key",
            },
            json={
                "model": "gpt-4o",
                "messages": [{"role": "user", "content": "Retry identical loop query #42"}],
            },
        )
        dt_ms = (time.perf_counter() - t0) * 1000.0
        if resp.status_code == 429:
            blocked_count += 1
            blocked_latencies_ms.append(dt_ms)

    for i in range(downgrade_requests):
        t0 = time.perf_counter()
        resp = client.post(
            "/proxy/v1/chat/completions",
            headers={
                "X-Agent-ID": "bench-downgrade-bot",
                "Authorization": "Bearer bench-key",
            },
            json={
                "model": "gpt-4o",
                "messages": [{"role": "user", "content": f"Short classify task #{i}"}],
            },
        )
        dt_ms = (time.perf_counter() - t0) * 1000.0
        if resp.status_code == 200:
            downgraded_latencies_ms.append(dt_ms)

    total_actual = sum(r["cost_usd"] for r in fake_db.calls)
    total_unprotected = sum(r["unprotected_cost_usd"] for r in fake_db.calls)
    total_saved = sum(r["saved_usd"] for r in fake_db.calls)
    savings_pct = (total_saved / total_unprotected * 100.0) if total_unprotected > 0 else 0.0

    blocked_sorted = sorted(blocked_latencies_ms)
    return {
        "total_requests": loop_requests + downgrade_requests,
        "loop_requests": loop_requests,
        "blocked_429": blocked_count,
        "downgraded_200": len(downgraded_latencies_ms),
        "block_median_ms": round(statistics.median(blocked_sorted), 2) if blocked_sorted else 0.0,
        "block_p95_ms": round(_percentile(blocked_sorted, 95), 2),
        "downgrade_median_ms": round(statistics.median(downgraded_latencies_ms), 2) if downgraded_latencies_ms else 0.0,
        "unprotected_usd": round(total_unprotected, 4),
        "actual_usd": round(total_actual, 4),
        "saved_usd": round(total_saved, 4),
        "savings_pct": round(savings_pct, 1),
    }


if __name__ == "__main__":
    summary = run_benchmark()
    print("=== BurnBrake Inline Proxy Benchmark (In-Process TestClient) ===")
    for k, v in summary.items():
        print(f"  {k}: {v}")
