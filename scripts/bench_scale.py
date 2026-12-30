"""Zero-API-key multi-tier concurrency scale benchmark against a live local Uvicorn server.

Run from repo root:
    python scripts/bench_scale.py
"""

from __future__ import annotations

import asyncio
import ctypes
import os
import platform
import socket
import statistics
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import httpx
import uvicorn

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import main as main_mod  # noqa: E402
import proxy as proxy_mod  # noqa: E402
from tests.test_hardening import _wire_fake_db  # noqa: E402


def _percentile(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, int((p / 100.0) * len(ordered) + 0.999999) - 1))
    return ordered[idx]


def _peak_rss_mib() -> float:
    """Return peak resident set size in MiB using stdlib only."""
    if sys.platform == "win32":
        class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
            _fields_ = [
                ("cb", ctypes.c_ulong),
                ("PageFaultCount", ctypes.c_ulong),
                ("PeakWorkingSetSize", ctypes.c_size_t),
                ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                ("PagefileUsage", ctypes.c_size_t),
                ("PeakPagefileUsage", ctypes.c_size_t),
            ]

        counters = PROCESS_MEMORY_COUNTERS()
        counters.cb = ctypes.sizeof(PROCESS_MEMORY_COUNTERS)
        kernel32 = ctypes.windll.kernel32
        kernel32.GetCurrentProcess.restype = ctypes.c_void_p
        kernel32.K32GetProcessMemoryInfo.argtypes = [
            ctypes.c_void_p,
            ctypes.POINTER(PROCESS_MEMORY_COUNTERS),
            ctypes.c_ulong,
        ]
        kernel32.K32GetProcessMemoryInfo.restype = ctypes.c_int
        handle = kernel32.GetCurrentProcess()
        if kernel32.K32GetProcessMemoryInfo(handle, ctypes.byref(counters), counters.cb):
            return counters.PeakWorkingSetSize / (1024.0 * 1024.0)
        return 0.0

    import resource

    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    divisor = 1024.0 * 1024.0 if sys.platform == "darwin" else 1024.0
    return rss / divisor


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class _AttrPatch:
    def setattr(self, target: Any, name: str, val: Any) -> None:
        setattr(target, name, val)


async def _run_tier_async(base_url: str, db: Any, concurrency: int) -> dict[str, Any]:
    db.calls.clear()
    db.policies.clear()
    proxy_mod._loop_cache._hits.clear()
    proxy_mod._reservations._reserved_spend.clear()
    proxy_mod._reservations._in_flight_calls.clear()

    per_call_reserve = proxy_mod.compute_simulated_cost("gpt-4o", 10, 64)
    cap_a = round(per_call_reserve * 2.2, 6)
    cap_b = round(per_call_reserve * 5.2, 6)
    cap_ctrl = 100.0

    n_a = max(20, concurrency * 2)
    n_b = max(4, concurrency // 2 or 2)
    n_ctrl = max(8, concurrency // 2 or 4)

    limits = httpx.Limits(max_connections=max(64, concurrency * 2), max_keepalive_connections=max(32, concurrency))
    async with httpx.AsyncClient(base_url=base_url, timeout=15.0, limits=limits) as client:
        for aid, cap in (("scale-agent-a", cap_a), ("scale-agent-b", cap_b), ("scale-control", cap_ctrl)):
            await client.put(
                f"/api/policies/{aid}",
                json={
                    "is_paused": False,
                    "budget_limit_usd": cap,
                    "rate_limit_rpm": 500,
                    "breaker_enabled": False,
                    "auto_downgrade": False,
                    "allowed_purpose": "",
                },
            )

        jobs: list[tuple[str, int]] = (
            [("scale-agent-a", i) for i in range(n_a)]
            + [("scale-agent-b", i) for i in range(n_b)]
            + [("scale-control", i) for i in range(n_ctrl)]
        )
        sem = asyncio.Semaphore(concurrency)

        async def send_one(job: tuple[str, int]) -> tuple[str, int, float]:
            aid, idx = job
            async with sem:
                t0 = time.perf_counter()
                res = await client.post(
                    "/proxy/v1/chat/completions",
                    headers={"Authorization": "Bearer sk-bench", "X-Agent-ID": aid},
                    json={
                        "model": "gpt-4o",
                        "max_tokens": 64,
                        "messages": [{"role": "user", "content": f"scale probe {aid} #{idx}"}],
                    },
                )
                dt_ms = (time.perf_counter() - t0) * 1000.0
                return aid, res.status_code, dt_ms

        wall_start = time.perf_counter()
        outcomes = await asyncio.gather(*(send_one(j) for j in jobs))
        wall_s = max(time.perf_counter() - wall_start, 1e-6)

    allowed = sum(1 for _, code, _ in outcomes if code == 200)
    blocked_429 = sum(1 for _, code, _ in outcomes if code == 429)
    ctrl_total = sum(1 for aid, _, _ in outcomes if aid == "scale-control")
    ctrl_blocked = sum(1 for aid, code, _ in outcomes if aid == "scale-control" and code != 200)
    ctrl_fp_pct = (ctrl_blocked / ctrl_total * 100.0) if ctrl_total else 0.0
    block_latencies = [dt for _, code, dt in outcomes if code == 429]

    spend_a = sum(float(c["cost_usd"]) for c in db.calls if c["agent_id"] == "scale-agent-a" and not c["is_blocked"])
    spend_b = sum(float(c["cost_usd"]) for c in db.calls if c["agent_id"] == "scale-agent-b" and not c["is_blocked"])
    overshoot = max(0.0, spend_a - cap_a) + max(0.0, spend_b - cap_b)

    known_agents = {"scale-agent-a", "scale-agent-b", "scale-control"}
    leaks = sum(1 for c in db.calls if c["agent_id"] not in known_agents)
    if spend_a > cap_a + 1e-6 or spend_b > cap_b + 1e-6:
        leaks += 1

    return {
        "concurrency": concurrency,
        "sent": len(jobs),
        "allowed": allowed,
        "blocked": blocked_429,
        "ctrl_fp_pct": ctrl_fp_pct,
        "overshoot_usd": overshoot,
        "leaks": leaks,
        "med_block_ms": statistics.median(block_latencies) if block_latencies else 0.0,
        "p95_block_ms": _percentile(block_latencies, 95.0),
        "rps": len(jobs) / wall_s,
        "rss_mib": _peak_rss_mib(),
    }


def main() -> None:
    os.environ["DATABASE_URL"] = ""
    db = _wire_fake_db(_AttrPatch())  # type: ignore[arg-type]

    async def fast_acompletion(**kwargs):
        await asyncio.sleep(0.002)
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="ok"))],
            usage=SimpleNamespace(prompt_tokens=10, completion_tokens=64),
        )

    proxy_mod.litellm.acompletion = fast_acompletion

    port = _free_port()
    config = uvicorn.Config(main_mod.app, host="127.0.0.1", port=port, log_level="error")
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()

    base_url = f"http://127.0.0.1:{port}"
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        try:
            r = httpx.get(f"{base_url}/", timeout=1.0)
            if r.status_code == 200:
                break
        except Exception:
            time.sleep(0.05)

    try:
        tiers = [1, 10, 25, 50]
        rows = [asyncio.run(_run_tier_async(base_url, db, t)) for t in tiers]
    finally:
        server.should_exit = True
        thread.join(timeout=3.0)

    print(
        f"Environment: {platform.platform()} | Python {platform.python_version()} | CPUs: {os.cpu_count()} | {datetime.now(timezone.utc).isoformat()}"
    )
    print(
        "Methodology & Caveats: Live local Uvicorn ASGI server + httpx.AsyncClient, real _ReservationTracker (threading.Lock), _PromptLoopCache, purpose_guard, and cost math; InMemoryFakeDB + mocked litellm.acompletion (2ms delay, $0 API cost)."
    )
    print()
    print(
        "| Concurrency | Sent | Allowed (`200`) | Blocked (`429`) | Control FP | Overshoot | Cross-Agent Leaks | Median Block (ms) | p95 Block (ms) | Throughput (req/s) | Peak RSS (MiB) |"
    )
    print("| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |")
    for r in rows:
        print(
            f"| {r['concurrency']} | {r['sent']} | {r['allowed']} | {r['blocked']} "
            f"| {r['ctrl_fp_pct']:.1f}% | ${r['overshoot_usd']:.2f} | {r['leaks']} "
            f"| {r['med_block_ms']:.2f} | {r['p95_block_ms']:.2f} "
            f"| {r['rps']:.1f} | {r['rss_mib']:.1f} |"
        )


if __name__ == "__main__":
    main()
