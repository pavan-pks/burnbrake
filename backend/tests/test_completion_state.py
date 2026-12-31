"""Tests for streaming completion_state tracking (completed vs aborted vs failed)."""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import main as main_mod
import proxy as proxy_mod
from projections import compute_spend_projection
from tests.test_hardening import _wire_fake_db


def _mock_5_chunk_stream(monkeypatch):
    async def fake_stream(**_kwargs):
        async def gen():
            for i in range(5):
                await asyncio.sleep(0.005)
                payload = {"choices": [{"delta": {"content": f"tok{i} "}}]}
                if i == 4:
                    payload["usage"] = {"prompt_tokens": 12, "completion_tokens": 10}
                yield payload

        return gen()

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", fake_stream)


def _setup_agent(client: TestClient, agent_id: str) -> None:
    client.put(
        f"/api/policies/{agent_id}",
        json={
            "is_paused": False,
            "budget_limit_usd": 10.0,
            "rate_limit_rpm": 60,
            "breaker_enabled": True,
            "auto_downgrade": False,
            "allowed_purpose": "",
        },
    )


def test_client_abort_marks_call_aborted(monkeypatch):
    db = _wire_fake_db(monkeypatch)
    proxy_mod._reservations.clear()
    _mock_5_chunk_stream(monkeypatch)

    with TestClient(main_mod.app) as client:
        _setup_agent(client, "abort-agent")
        with client.stream(
            "POST",
            "/proxy/v1/chat/completions",
            headers={"Authorization": "Bearer sk-test", "X-Agent-ID": "abort-agent"},
            json={"model": "gpt-4o", "stream": True, "messages": [{"role": "user", "content": "Hello"}]},
        ) as resp:
            assert resp.status_code == 200
            for line in resp.iter_lines():
                if line.startswith("data:"):
                    break

    assert len(db.calls) == 1
    row = db.calls[0]
    assert row["completion_state"] == "aborted"
    assert "tok0" in row["response"]
    assert row["saved_usd"] == 0.0
    assert proxy_mod._reservations.snapshot() == {}


def test_client_abort_does_not_trip_similarity_counter(monkeypatch):
    db = _wire_fake_db(monkeypatch)
    proxy_mod._reservations.clear()
    _mock_5_chunk_stream(monkeypatch)
    monkeypatch.setattr(proxy_mod, "get_embedding", lambda _text: [1.0] + [0.0] * 767)

    with TestClient(main_mod.app) as client:
        _setup_agent(client, "abort-loop-agent")
        for idx in range(4):
            with client.stream(
                "POST",
                "/proxy/v1/chat/completions",
                headers={"Authorization": "Bearer sk-test", "X-Agent-ID": "abort-loop-agent"},
                json={
                    "model": "gpt-4o",
                    "stream": True,
                    "messages": [{"role": "user", "content": f"Repeat aborted prompt #{idx}"}],
                },
            ) as resp:
                assert resp.status_code == 200
                for line in resp.iter_lines():
                    if line.startswith("data:"):
                        break

    assert len(db.calls) == 4
    assert all(c["completion_state"] == "aborted" for c in db.calls)
    assert db.count_recent_similar_calls("abort-loop-agent", [1.0] + [0.0] * 767, minutes=5) == 0
    assert db.get_policy("abort-loop-agent")["circuit_tripped"] is False


def test_provider_exception_marks_call_failed(monkeypatch):
    db = _wire_fake_db(monkeypatch)
    proxy_mod._reservations.clear()

    async def failing_stream(**_kwargs):
        async def gen():
            yield {"choices": [{"delta": {"content": "partial "}}]}
            raise RuntimeError("upstream reset")

        return gen()

    monkeypatch.setattr(proxy_mod.litellm, "acompletion", failing_stream)

    with TestClient(main_mod.app) as client:
        _setup_agent(client, "fail-stream-agent")
        with client.stream(
            "POST",
            "/proxy/v1/chat/completions",
            headers={"Authorization": "Bearer sk-test", "X-Agent-ID": "fail-stream-agent"},
            json={"model": "gpt-4o", "stream": True, "messages": [{"role": "user", "content": "Hi"}]},
        ) as resp:
            assert resp.status_code == 200
            body = "".join(resp.iter_text())
            assert "Upstream stream error" in body

    assert proxy_mod._reservations.snapshot() == {}
    assert db.count_recent_similar_calls("fail-stream-agent", [1.0] + [0.0] * 767, minutes=5) == 0


def test_completed_stream_marks_call_completed(monkeypatch):
    db = _wire_fake_db(monkeypatch)
    proxy_mod._reservations.clear()
    _mock_5_chunk_stream(monkeypatch)

    with TestClient(main_mod.app) as client:
        _setup_agent(client, "complete-agent")
        with client.stream(
            "POST",
            "/proxy/v1/chat/completions",
            headers={"Authorization": "Bearer sk-test", "X-Agent-ID": "complete-agent"},
            json={"model": "gpt-4o", "stream": True, "messages": [{"role": "user", "content": "Full stream"}]},
        ) as resp:
            assert resp.status_code == 200
            lines = list(resp.iter_lines())
            assert any("[DONE]" in ln for ln in lines)

    assert len(db.calls) == 1
    row = db.calls[0]
    assert row["completion_state"] == "completed"
    assert "tok4" in row["response"]


def test_aborted_spend_still_counts_toward_projection(monkeypatch):
    db = _wire_fake_db(monkeypatch)
    proxy_mod._reservations.clear()
    _mock_5_chunk_stream(monkeypatch)

    with TestClient(main_mod.app) as client:
        _setup_agent(client, "proj-abort-agent")
        with client.stream(
            "POST",
            "/proxy/v1/chat/completions",
            headers={"Authorization": "Bearer sk-test", "X-Agent-ID": "proj-abort-agent"},
            json={"model": "gpt-4o", "stream": True, "messages": [{"role": "user", "content": "Count my cost"}]},
        ) as resp:
            for line in resp.iter_lines():
                if line.startswith("data:"):
                    break

    assert len(db.calls) == 1
    assert db.calls[0]["cost_usd"] > 0
    proj = compute_spend_projection(db.calls, budget_limit_usd=10.0)
    assert proj["current_spend_usd"] == round(db.calls[0]["cost_usd"], 6)
    assert proj["burn_rate_per_hour"] > 0
