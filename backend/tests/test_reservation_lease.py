"""Tests for _ReservationTracker leases, idempotent release, TTL expiry, and cancellation."""

from __future__ import annotations

import asyncio
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import main as main_mod
import proxy as proxy_mod
from tests.test_hardening import _wire_fake_db


def test_cancelled_request_releases_reservation(monkeypatch):
    _wire_fake_db(monkeypatch)
    proxy_mod._reservations.clear()

    async def cancel_upstream(**_kwargs):
        raise asyncio.CancelledError()

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", cancel_upstream)

    policy = {
        "agent_id": "cancel-agent",
        "is_paused": False,
        "budget_limit_usd": 0.01,
        "rate_limit_rpm": 30,
        "breaker_enabled": True,
        "circuit_tripped": False,
        "auto_downgrade": False,
        "allowed_purpose": "",
    }
    monkeypatch.setattr(proxy_mod, "get_policy", lambda _aid: dict(policy))
    monkeypatch.setattr(proxy_mod, "get_agent_spend", lambda _aid: 0.0)
    monkeypatch.setattr(proxy_mod, "count_calls_last_minute", lambda _aid, reference_timestamp=None: 0)

    body = proxy_mod.ChatCompletionRequest(
        model="gpt-4o",
        messages=[proxy_mod.ChatMessage(role="user", content="Cancel mid-flight")],
    )

    with pytest.raises(asyncio.CancelledError):
        asyncio.run(
            proxy_mod.evaluate_policy_and_dispatch(
                body=body,
                agent_id="cancel-agent",
                task_id="cancel-task",
                caller_api_key="sk-test",
            )
        )

    assert proxy_mod._reservations.snapshot() == {}
    err, handle = proxy_mod._reservations.reserve(
        agent_id="cancel-agent",
        read_state_fn=lambda: (0.0, 0),
        budget_limit=0.01,
        rate_limit_rpm=30,
        reserved_cost=0.01,
    )
    assert err is None
    assert handle is not None
    assert proxy_mod._reservations.release(handle) is True


def test_double_release_is_idempotent():
    tracker = proxy_mod._ReservationTracker()
    err, h1 = tracker.reserve("idem-agent", lambda: (0.0, 0), 1.0, 10, 0.4)
    _, h2 = tracker.reserve("idem-agent", lambda: (0.0, 0), 1.0, 10, 0.4)
    assert err is None
    assert tracker.release(h1) is True
    assert tracker.release(h1) is False
    snap = tracker.snapshot()
    assert snap["idem-agent"]["count"] == 1
    assert snap["idem-agent"]["reserved_usd"] == pytest.approx(0.4)
    assert tracker.release(h2) is True
    assert tracker.snapshot() == {}


def test_expired_lease_is_reclaimed_by_sweep():
    tracker = proxy_mod._ReservationTracker()
    err, handle = tracker.reserve("ttl-agent", lambda: (0.0, 0), 0.5, 10, 0.5, ttl_s=0.03)
    assert err is None and handle is not None
    time.sleep(0.05)
    assert tracker.sweep_expired() == 1
    assert tracker.snapshot() == {}
    err2, handle2 = tracker.reserve("ttl-agent", lambda: (0.0, 0), 0.5, 10, 0.5, ttl_s=10.0)
    assert err2 is None and handle2 is not None
    tracker.release(handle2)


def test_expired_lease_does_not_block_admission():
    tracker = proxy_mod._ReservationTracker()
    err, _ = tracker.reserve("admit-ttl-agent", lambda: (0.0, 0), 0.5, 10, 0.5, ttl_s=0.03)
    assert err is None
    time.sleep(0.05)
    # No explicit sweep_expired() call — admission itself must ignore expired leases
    err2, handle2 = tracker.reserve("admit-ttl-agent", lambda: (0.0, 0), 0.5, 10, 0.5, ttl_s=10.0)
    assert err2 is None and handle2 is not None
    tracker.release(handle2)


def test_concurrent_burst_never_exceeds_cap():
    tracker = proxy_mod._ReservationTracker()
    cap = 0.05
    cost = 0.02
    admitted: list[proxy_mod.Reservation] = []

    def worker():
        err, h = tracker.reserve("burst-lease-agent", lambda: (0.0, 0), cap, 100, cost)
        if err is None and h is not None:
            admitted.append(h)

    with ThreadPoolExecutor(max_workers=16) as pool:
        futs = [pool.submit(worker) for _ in range(16)]
        for f in futs:
            f.result()

    assert len(admitted) == 2
    assert tracker.snapshot()["burst-lease-agent"]["reserved_usd"] == pytest.approx(0.04)


def test_settle_after_expiry_does_not_corrupt_counters():
    tracker = proxy_mod._ReservationTracker()
    err1, expired_handle = tracker.reserve("corrupt-agent", lambda: (0.0, 0), 1.0, 10, 0.5, ttl_s=0.03)
    assert err1 is None
    time.sleep(0.05)
    assert tracker.sweep_expired() == 1

    err2, active_handle = tracker.reserve("corrupt-agent", lambda: (0.0, 0), 1.0, 10, 0.3, ttl_s=10.0)
    assert err2 is None

    assert tracker.settle(expired_handle) is False
    snap = tracker.snapshot()
    assert snap["corrupt-agent"]["count"] == 1
    assert snap["corrupt-agent"]["reserved_usd"] == pytest.approx(0.3)
    tracker.release(active_handle)


def test_reservations_endpoint_requires_operator_key_and_returns_snapshot(monkeypatch):
    _wire_fake_db(monkeypatch)
    proxy_mod._reservations.clear()
    monkeypatch.setenv("OPERATOR_API_KEY", "secret-op")

    _, h = proxy_mod._reservations.reserve("snap-agent", lambda: (0.0, 0), 5.0, 10, 0.25)
    try:
        with TestClient(main_mod.app) as client:
            unauth = client.get("/api/reservations")
            assert unauth.status_code == 401
            authed = client.get("/api/reservations", headers={"X-Operator-Key": "secret-op"})
            assert authed.status_code == 200
            data = authed.json()
            assert data["snap-agent"]["count"] == 1
            assert data["snap-agent"]["reserved_usd"] == pytest.approx(0.25)
    finally:
        proxy_mod._reservations.release(h)
