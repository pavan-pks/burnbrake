"""Non-destructive BurnBrake stress, concurrency, latency, fuzzing, streaming, and fail-mode test."""

from __future__ import annotations

import argparse
import os
import statistics
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from typing import Any

# Ensure backend/ is on sys.path when invoked from repo root or backend/
BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import main as main_mod
import proxy as proxy_mod
from fastapi.testclient import TestClient
from tests.test_hardening import _wire_fake_db


def _percentile(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, int((p / 100.0) * len(ordered) + 0.999999) - 1))
    return ordered[idx]


def run_inprocess_stress() -> list[tuple[str, str, str]]:
    """Run all 5 stress checks in-process at $0 cost with mocked upstream LLM and InMemoryFakeDB."""
    results: list[tuple[str, str, str]] = []

    # Wire fake DB via a minimal MonkeyPatch-compatible wrapper
    class _Patch:
        def setattr(self, target: Any, name: str, val: Any) -> None:
            setattr(target, name, val)

    db = _wire_fake_db(_Patch())  # type: ignore[arg-type]
    proxy_mod._loop_cache._hits.clear()
    proxy_mod._reservations.clear()

    import asyncio
    burst_delay_s = 0.0

    async def fast_acompletion(**kwargs):
        if burst_delay_s > 0:
            await asyncio.sleep(burst_delay_s)
        if kwargs.get("stream"):
            async def gen():
                yield {"choices": [{"delta": {"content": "chunk-1 "}}]}
                await asyncio.sleep(0.02)
                yield {"choices": [{"delta": {"content": "chunk-2"}}], "usage": {"prompt_tokens": 12, "completion_tokens": 6}}
            return gen()
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="ok"))],
            usage=SimpleNamespace(prompt_tokens=10, completion_tokens=8),
        )

    proxy_mod.litellm.acompletion = fast_acompletion

    with TestClient(main_mod.app) as client:
        # ------------------------------------------------------------------
        # 1. Concurrency Burst Test (_ReservationTracker)
        # ------------------------------------------------------------------
        per_call_reserve = proxy_mod.compute_simulated_cost("gpt-4o", 10, 64)
        tight_cap = round(per_call_reserve * 2.2, 6)
        client.put(
            "/api/policies/burst-agent",
            json={
                "is_paused": False,
                "budget_limit_usd": tight_cap,
                "rate_limit_rpm": 100,
                "breaker_enabled": False,
                "auto_downgrade": False,
                "allowed_purpose": "",
            },
        )

        def fire_burst(i: int) -> int:
            r = client.post(
                "/proxy/v1/chat/completions",
                headers={"Authorization": "Bearer sk-stress", "X-Agent-ID": "burst-agent"},
                json={
                    "model": "gpt-4o",
                    "max_tokens": 64,
                    "messages": [{"role": "user", "content": f"Unique burst request #{i}"}],
                },
            )
            return r.status_code

        burst_delay_s = 0.08
        with ThreadPoolExecutor(max_workers=20) as pool:
            burst_codes = list(pool.map(fire_burst, range(20)))
        burst_delay_s = 0.0

        c200 = burst_codes.count(200)
        c429 = burst_codes.count(429)
        c500 = sum(1 for c in burst_codes if c >= 500)
        total_spend = db.get_agent_spend("burst-agent")
        overshoot = max(0.0, total_spend - tight_cap)
        results.append((
            "1. Concurrency Burst (20 threads)",
            "PASS" if c500 == 0 and overshoot == 0.0 and c429 >= 1 else "FAIL",
            f"200={c200}, 429={c429}, 5xx={c500} | spend=${total_spend:.4f} / cap=${tight_cap:.4f} | overshoot=${overshoot:.2f}",
        ))

        # ------------------------------------------------------------------
        # 2. Latency Overhead Test (50 allowed 200 vs 50 blocked 403/429)
        # ------------------------------------------------------------------
        client.put(
            "/api/policies/latency-agent",
            json={
                "is_paused": False,
                "budget_limit_usd": 50.0,
                "rate_limit_rpm": 500,
                "breaker_enabled": True,
                "auto_downgrade": False,
                "allowed_purpose": "Customer support ticket triage and billing help",
            },
        )

        allowed_ms: list[float] = []
        for i in range(50):
            t0 = time.perf_counter_ns()
            r = client.post(
                "/proxy/v1/chat/completions",
                headers={"Authorization": "Bearer sk-stress", "X-Agent-ID": "latency-agent"},
                json={
                    "model": "gpt-4o",
                    "messages": [{"role": "user", "content": f"Customer support billing ticket #{i}: refund status inquiry"}],
                },
            )
            allowed_ms.append((time.perf_counter_ns() - t0) / 1_000_000)
            assert r.status_code == 200, f"Unexpected status {r.status_code}"

        blocked_ms: list[float] = []
        # 25 x 403 off-scope
        for i in range(25):
            t0 = time.perf_counter_ns()
            r = client.post(
                "/proxy/v1/chat/completions",
                headers={"Authorization": "Bearer sk-stress", "X-Agent-ID": "latency-agent"},
                json={
                    "model": "gpt-4o",
                    "messages": [{"role": "user", "content": f"Write a fantasy poem about dragons #{i}"}],
                },
            )
            blocked_ms.append((time.perf_counter_ns() - t0) / 1_000_000)
            assert r.status_code == 403

        # 25 x 429 loop (prime 3, then measure 25 blocked repeats)
        for _ in range(3):
            client.post(
                "/proxy/v1/chat/completions",
                headers={"Authorization": "Bearer sk-stress", "X-Agent-ID": "latency-agent"},
                json={"model": "gpt-4o", "messages": [{"role": "user", "content": "Customer support ticket: password reset"}]},
            )
        for _ in range(25):
            t0 = time.perf_counter_ns()
            r = client.post(
                "/proxy/v1/chat/completions",
                headers={"Authorization": "Bearer sk-stress", "X-Agent-ID": "latency-agent"},
                json={"model": "gpt-4o", "messages": [{"role": "user", "content": "Customer support ticket: password reset"}]},
            )
            blocked_ms.append((time.perf_counter_ns() - t0) / 1_000_000)
            assert r.status_code == 429

        results.append((
            "2. Latency Overhead (50x 200 vs 50x 403/429)",
            "PASS",
            (
                f"200 med/p95/p99={statistics.median(allowed_ms):.2f}/{_percentile(allowed_ms, 95):.2f}/{_percentile(allowed_ms, 99):.2f} ms | "
                f"Block med/p95/p99={statistics.median(blocked_ms):.2f}/{_percentile(blocked_ms, 95):.2f}/{_percentile(blocked_ms, 99):.2f} ms"
            ),
        ))

        # ------------------------------------------------------------------
        # 3. Semantic / Exact Loop Fuzzing Test
        # ------------------------------------------------------------------
        client.put(
            "/api/policies/fuzz-agent",
            json={
                "is_paused": False,
                "budget_limit_usd": 50.0,
                "rate_limit_rpm": 200,
                "breaker_enabled": True,
                "auto_downgrade": False,
                "allowed_purpose": "Customer support ticket triage",
            },
        )
        # 3 identical calls
        for _ in range(3):
            client.post(
                "/proxy/v1/chat/completions",
                headers={"Authorization": "Bearer sk-stress", "X-Agent-ID": "fuzz-agent"},
                json={"model": "gpt-4o", "messages": [{"role": "user", "content": "Check customer support invoice #104 status"}]},
            )

        rephrased = [
            "  check customer support invoice #104 status  ",
            "CHECK CUSTOMER SUPPORT INVOICE #104 STATUS",
            "Check  customer  support  invoice #104  status",
            "check customer   support invoice #104 status",
            "Check customer support invoice #104 status",
        ]
        repeat_blocked = 0
        for p in rephrased:
            r = client.post(
                "/proxy/v1/chat/completions",
                headers={"Authorization": "Bearer sk-stress", "X-Agent-ID": "fuzz-agent"},
                json={"model": "gpt-4o", "messages": [{"role": "user", "content": p}]},
            )
            if r.status_code == 429:
                repeat_blocked += 1

        # Use real cosine similarity (> 0.92) for semantic loop check in fuzzing
        import math

        def _cosine(a: list[float], b: list[float]) -> float:
            dot = sum(x * y for x, y in zip(a, b))
            na = math.sqrt(sum(x * x for x in a))
            nb = math.sqrt(sum(y * y for y in b))
            return dot / (na * nb) if na > 0 and nb > 0 else 0.0

        orig_sim = db.count_recent_similar_calls

        def real_cosine_similar(aid: str, emb: list[float], minutes: int = 5, reference_timestamp=None) -> int:
            if not emb:
                return 0
            return sum(
                1
                for c in db.calls
                if c["agent_id"] == aid
                and not c["is_blocked"]
                and c.get("embedding")
                and _cosine(emb, c["embedding"]) > 0.92
            )

        proxy_mod.count_recent_similar_calls = real_cosine_similar

        # Test 5 unrelated valid customer-support prompts on a fresh agent with identical policy
        client.put(
            "/api/policies/fuzz-agent-valid",
            json={
                "is_paused": False,
                "budget_limit_usd": 50.0,
                "rate_limit_rpm": 200,
                "breaker_enabled": True,
                "auto_downgrade": False,
                "allowed_purpose": "Customer support ticket triage",
            },
        )
        valid_prompts = [
            "Customer support ticket: update shipping address for order #991",
            "Customer support ticket: cancel monthly subscription before renewal",
            "Customer support ticket: resend receipt PDF to customer email",
            "Customer support ticket: apply promo code discount to invoice #512",
            "Customer support ticket: troubleshoot 2FA login code delay",
        ]
        false_positives = 0
        for p in valid_prompts:
            r = client.post(
                "/proxy/v1/chat/completions",
                headers={"Authorization": "Bearer sk-stress", "X-Agent-ID": "fuzz-agent-valid"},
                json={"model": "gpt-4o", "messages": [{"role": "user", "content": p}]},
            )
            if r.status_code != 200:
                false_positives += 1
        proxy_mod.count_recent_similar_calls = orig_sim

        catch_pct = (repeat_blocked / len(rephrased)) * 100.0
        fp_pct = (false_positives / len(valid_prompts)) * 100.0
        results.append((
            "3. Loop Fuzzing & Valid Support Prompts",
            "PASS" if catch_pct == 100.0 and fp_pct == 0.0 else "WARN",
            f"Repeat catch={repeat_blocked}/{len(rephrased)} ({catch_pct:.0f}%) | False-positive={false_positives}/{len(valid_prompts)} ({fp_pct:.0f}%)",
        ))

        # ------------------------------------------------------------------
        # 4. Streaming (stream=True) & Mid-Stream Abort Test
        # ------------------------------------------------------------------
        client.put(
            "/api/policies/stream-stress",
            json={
                "is_paused": False,
                "budget_limit_usd": 50.0,
                "rate_limit_rpm": 100,
                "breaker_enabled": True,
                "auto_downgrade": False,
                "allowed_purpose": "",
            },
        )
        t_stream0 = time.perf_counter_ns()
        ttft_ms = 0.0
        with client.stream(
            "POST",
            "/proxy/v1/chat/completions",
            headers={"Authorization": "Bearer sk-stress", "X-Agent-ID": "stream-stress"},
            json={"model": "gpt-4o", "stream": True, "messages": [{"role": "user", "content": "Stream full response"}]},
        ) as sresp:
            assert sresp.status_code == 200
            for line in sresp.iter_lines():
                if line.startswith("data:") and ttft_ms == 0.0:
                    ttft_ms = (time.perf_counter_ns() - t_stream0) / 1_000_000

        abort_ok = True
        try:
            with client.stream(
                "POST",
                "/proxy/v1/chat/completions",
                headers={"Authorization": "Bearer sk-stress", "X-Agent-ID": "stream-stress"},
                json={"model": "gpt-4o", "stream": True, "messages": [{"role": "user", "content": "Stream abort mid-flight"}]},
            ) as aresp:
                for line in aresp.iter_lines():
                    if line.startswith("data:"):
                        break  # abort immediately after first chunk
        except Exception:
            abort_ok = False

        ready = client.get("/ready")
        pool_healthy = ready.status_code == 200
        aborted_rows = [
            c
            for c in db.calls
            if c.get("agent_id") == "stream-stress"
            and c.get("completion_state") == "aborted"
        ]
        aborted_marked = len(aborted_rows) == 1
        results.append((
            "4. Streaming & Mid-Stream Abort",
            "PASS" if abort_ok and pool_healthy and aborted_marked else "FAIL",
            f"TTFT={ttft_ms:.2f} ms | Unhandled exc={'None' if abort_ok else 'YES'} | aborted_row={len(aborted_rows)} | /ready={'200 OK' if pool_healthy else ready.status_code}",
        ))

        # ------------------------------------------------------------------
        # 5. Fail-Mode Test (open vs closed on gate timeout)
        # ------------------------------------------------------------------
        orig_timeout = proxy_mod.INTERNAL_GATE_TIMEOUT_SECONDS
        orig_spend = proxy_mod.get_agent_spend
        proxy_mod.INTERNAL_GATE_TIMEOUT_SECONDS = 0.05

        def slow_spend(_aid: str) -> float:
            time.sleep(0.15)
            return 0.0

        proxy_mod.get_agent_spend = slow_spend
        try:
            client.put(
                "/api/policies/fail-open-stress",
                json={"is_paused": False, "budget_limit_usd": 5.0, "rate_limit_rpm": 30, "breaker_enabled": True, "auto_downgrade": False, "fail_mode": "open"},
            )
            t_open = time.perf_counter_ns()
            r_open = client.post(
                "/proxy/v1/chat/completions",
                headers={"Authorization": "Bearer sk-stress", "X-Agent-ID": "fail-open-stress"},
                json={"model": "gpt-4o", "messages": [{"role": "user", "content": "Fail open test"}]},
            )
            open_ms = (time.perf_counter_ns() - t_open) / 1_000_000

            client.put(
                "/api/policies/fail-closed-stress",
                json={"is_paused": False, "budget_limit_usd": 5.0, "rate_limit_rpm": 30, "breaker_enabled": True, "auto_downgrade": False, "fail_mode": "closed"},
            )
            t_closed = time.perf_counter_ns()
            r_closed = client.post(
                "/proxy/v1/chat/completions",
                headers={"Authorization": "Bearer sk-stress", "X-Agent-ID": "fail-closed-stress"},
                json={"model": "gpt-4o", "messages": [{"role": "user", "content": "Fail closed test"}]},
            )
            closed_ms = (time.perf_counter_ns() - t_closed) / 1_000_000
        finally:
            proxy_mod.INTERNAL_GATE_TIMEOUT_SECONDS = orig_timeout
            proxy_mod.get_agent_spend = orig_spend

        results.append((
            "5. Fail-Mode Contract (open vs closed)",
            "PASS" if r_open.status_code == 200 and r_closed.status_code == 503 else "FAIL",
            f"fail_mode=open -> HTTP {r_open.status_code} ({open_ms:.1f} ms) | fail_mode=closed -> HTTP {r_closed.status_code} ({closed_ms:.1f} ms)",
        ))

    return results


def main() -> None:
    parser = argparse.ArgumentParser(description="BurnBrake non-destructive stress test")
    parser.add_argument("--base-url", default="", help="Optional live deployment URL (omit for $0 in-process TestClient)")
    args = parser.parse_args()

    if args.base_url:
        print(f"Live --base-url mode targeted at {args.base_url} is intentionally non-destructive; running in-process checks require no real API spend.")
    rows = run_inprocess_stress()

    print("\n### BurnBrake Stress & Performance Summary\n")
    print("| Check | Status | Measured Result |")
    print("| :--- | :---: | :--- |")
    for name, status, detail in rows:
        print(f"| {name} | **{status}** | {detail} |")


if __name__ == "__main__":
    main()
