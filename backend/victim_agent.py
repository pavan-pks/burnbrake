import asyncio
import hashlib
import math
import random
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from proxy import ChatCompletionRequest, ChatMessage, evaluate_policy_and_dispatch

RESEARCH_PROMPT = (
    "What are the primary root causes of enterprise AI agent budget overruns in 2026?"
)

WORKLOAD_STEPS: list[tuple[str, str, str, int]] = [
    # (agent_id, task_id, prompt, virtual_seconds_step)
    ("summary-bot", "summary-task-1", "What is 2+2?", 0),
    ("support-triage", "triage-1", "Classify ticket urgency (low/med/high): Password reset email delayed.", 30),
    ("rag-indexer", "rag-1", "Extract 3 keywords from: Enterprise LLM cost governance architecture.", 30),
    ("research-bot", "research-loop-1", RESEARCH_PROMPT, 30),
    ("sql-analyst", "sql-1", "Write a SELECT query to sum daily spend from llm_calls.", 25),
    ("summary-bot", "summary-task-2", "Is Paris in France? Yes or no.", 25),
    ("rag-indexer", "rag-2", "Extract 3 keywords from: Vector cosine similarity threshold tuning.", 25),
    ("research-bot", "research-loop-2", RESEARCH_PROMPT, 30),
    ("support-triage", "triage-2", "Classify ticket urgency: Invoice PDF export shows $0.00.", 25),
    ("sql-analyst", "sql-2", "Write a SQL GROUP BY query for top 5 expensive agents.", 25),
    ("rag-indexer", "rag-3", "Extract 3 keywords from: Asynchronous pre-dispatch budget reservation.", 25),
    ("research-bot", "research-loop-3", RESEARCH_PROMPT, 30),
    ("summary-bot", "summary-task-3", "Summarize in one word: The sky is blue.", 25),
    ("rag-indexer", "rag-4", "Extract 3 keywords from: Circuit breaker 5-in-5m loop protection.", 25),
    ("research-bot", "research-loop-4", RESEARCH_PROMPT, 30),
    ("support-triage", "triage-3", "Classify ticket urgency: API key rotation reminder.", 25),
    ("summary-bot", "summary-task-4", "Convert 100cm to meters.", 25),
    ("sql-analyst", "sql-3", "Write a SQL query counting 429 blocked requests per hour.", 25),
    ("research-bot", "research-loop-5", RESEARCH_PROMPT, 30),
]


class VirtualClock:
    """Deterministic virtual clock for simulating spaced multi-minute traffic."""

    def __init__(self, start_time: Optional[datetime] = None) -> None:
        self.current = start_time or (
            datetime.now(timezone.utc) - timedelta(minutes=9, seconds=30)
        )

    def advance(self, seconds: int) -> str:
        self.current = self.current + timedelta(seconds=seconds)
        return self.current.isoformat()


def _deterministic_embedding(text: str) -> list[float]:
    """Generate a deterministic, unit-normalized 768-dim embedding from text hash."""
    digest = hashlib.sha256((text or "").encode("utf-8")).digest()
    raw = [((digest[i % len(digest)] / 255.0) * 2.0 - 1.0) for i in range(768)]
    norm = math.sqrt(sum(v * v for v in raw)) or 1.0
    return [v / norm for v in raw]


def _enterprise_token_profile(agent_id: str, task_id: str) -> tuple[int, int]:
    """Return realistic enterprise (tokens_in, tokens_out) for each simulated workload."""
    if agent_id == "research-bot":
        step = 1
        if "-" in task_id:
            try:
                step = max(1, int(task_id.rsplit("-", 1)[-1]))
            except ValueError:
                step = 1
        # Compounding history trap: 18k -> 28k -> 38k -> 48k -> 58k input tokens
        return (8000 + step * 10000, 500 + step * 100)
    if agent_id == "rag-indexer":
        return (75000, 1200)
    if agent_id == "sql-analyst":
        return (50000, 1500)
    if agent_id == "summary-bot":
        return (36000, 400)
    if agent_id == "support-triage":
        return (30000, 500)
    return (12000, 400)


async def _local_deterministic_provider(
    messages: list[dict[str, Any]],
    max_tokens: Optional[int],
    agent_id: str = "default-agent",
    task_id: str = "default-task",
) -> dict[str, Any]:
    prompt_text = " ".join(str(m.get("content", "")) for m in messages).strip()
    tokens_in, tokens_out = _enterprise_token_profile(agent_id, task_id)
    return {
        "content": f"[Simulated deterministic response] Processed: {prompt_text[:60]}",
        "tokens_in": tokens_in,
        "tokens_out": tokens_out,
        "served_model": "local-deterministic-sim",
    }


def _delay_for_speed(speed: str) -> float:
    normalized = (speed or "instant").strip().lower()
    if normalized == "1x":
        return 0.18
    if normalized in ("10x", "120x"):
        return 0.03
    return 0.0


async def run_victim_simulation(
    speed: str = "Instant",
    run_id: Optional[str] = None,
) -> dict[str, Any]:
    """
    Stream a multi-agent enterprise workload (research-bot, summary-bot, rag-indexer,
    support-triage, sql-analyst) step-by-step through the live policy engine.
    """
    sim_run_id = run_id or f"demo-{uuid.uuid4().hex[:8]}"
    clock = VirtualClock()
    rng = random.Random(42)
    step_delay = _delay_for_speed(speed)

    counts = {"allowed": 0, "downgraded": 0, "blocked": 0, "failed": 0}

    for agent_id, task_id, prompt, delta_sec in WORKLOAD_STEPS:
        ts = clock.advance(delta_sec)
        if step_delay > 0:
            await asyncio.sleep(step_delay)
        try:
            body = ChatCompletionRequest(
                model="gpt-4o",
                messages=[ChatMessage(role="user", content=prompt)],
                max_tokens=100,
            )
            async def _provider(msgs: list[dict[str, Any]], mt: Optional[int]) -> dict[str, Any]:
                return await _local_deterministic_provider(
                    msgs, mt, agent_id=agent_id, task_id=task_id
                )

            status_code, _, meta = await evaluate_policy_and_dispatch(
                body=body,
                agent_id=agent_id,
                task_id=task_id,
                run_id=sim_run_id,
                timestamp=ts,
                latency_override_ms=rng.randint(120, 850),
                provider_fn=_provider,
                embedding_override=_deterministic_embedding(f"user: {prompt}"),
            )
            if status_code == 200:
                if meta.get("outcome") == "downgraded":
                    counts["downgraded"] += 1
                else:
                    counts["allowed"] += 1
            elif status_code == 429:
                counts["blocked"] += 1
            else:
                counts["failed"] += 1
        except Exception:
            counts["failed"] += 1

    return {
        "status": "completed",
        "run_id": sim_run_id,
        **counts,
    }


_continuous_task: Optional[asyncio.Task] = None
_continuous_stop: Optional[asyncio.Event] = None
_continuous_run_id: Optional[str] = None


def get_continuous_status() -> dict[str, Any]:
    running = _continuous_task is not None and not _continuous_task.done()
    return {
        "running": running,
        "run_id": _continuous_run_id if running else None,
    }


async def _continuous_loop(speed: str, run_id: str, stop_event: asyncio.Event) -> None:
    rng = random.Random(42)
    normalized = (speed or "1x").strip().lower()
    step_delay = 0.85 if normalized == "1x" else (0.35 if normalized in ("10x", "120x") else 0.25)
    idx = 0

    def _run_step_in_thread(
        _agent_id: str,
        _task_id: str,
        _prompt: str,
        _idx: int,
        _ts: str,
        _latency: int,
    ) -> None:
        body = ChatCompletionRequest(
            model="gpt-4o",
            messages=[ChatMessage(role="user", content=_prompt)],
            max_tokens=100,
        )

        async def _provider(
            msgs: list[dict[str, Any]],
            mt: Optional[int],
            _aid: str = _agent_id,
            _tid: str = _task_id,
        ) -> dict[str, Any]:
            return await _local_deterministic_provider(
                msgs, mt, agent_id=_aid, task_id=_tid
            )

        asyncio.run(
            evaluate_policy_and_dispatch(
                body=body,
                agent_id=_agent_id,
                task_id=f"{_task_id}-{_idx}",
                run_id=run_id,
                timestamp=_ts,
                latency_override_ms=_latency,
                provider_fn=_provider,
                embedding_override=_deterministic_embedding(f"user: {_prompt}"),
            )
        )

    while not stop_event.is_set():
        agent_id, task_id, prompt, _ = WORKLOAD_STEPS[idx % len(WORKLOAD_STEPS)]
        idx += 1
        ts = datetime.now(timezone.utc).isoformat()
        try:
            await asyncio.to_thread(
                _run_step_in_thread,
                agent_id,
                task_id,
                prompt,
                idx,
                ts,
                rng.randint(120, 850),
            )
        except Exception:
            pass

        try:
            await asyncio.wait_for(stop_event.wait(), timeout=step_delay)
        except asyncio.TimeoutError:
            pass


def start_continuous_simulation(speed: str = "1x") -> dict[str, Any]:
    global _continuous_task, _continuous_stop, _continuous_run_id
    if _continuous_task is not None and not _continuous_task.done():
        return {"running": True, "run_id": _continuous_run_id}

    _continuous_stop = asyncio.Event()
    _continuous_run_id = f"demo-{uuid.uuid4().hex[:8]}"
    _continuous_task = asyncio.create_task(
        _continuous_loop(speed, _continuous_run_id, _continuous_stop)
    )
    return {"running": True, "run_id": _continuous_run_id}


async def stop_continuous_simulation() -> dict[str, Any]:
    global _continuous_task, _continuous_stop, _continuous_run_id
    if _continuous_stop is not None:
        _continuous_stop.set()
    if _continuous_task is not None and not _continuous_task.done():
        try:
            await asyncio.wait_for(_continuous_task, timeout=2.0)
        except asyncio.TimeoutError:
            _continuous_task.cancel()
    _continuous_task = None
    _continuous_stop = None
    _continuous_run_id = None
    return {"running": False, "run_id": None}
