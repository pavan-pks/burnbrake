import asyncio
import hashlib
import math
import random
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Literal, Optional

from proxy import ChatCompletionRequest, ChatMessage, evaluate_policy_and_dispatch

SimSpeed = Literal["1x", "120x", "Instant"]

RESEARCH_PROMPT = (
    "What are the primary root causes of enterprise AI agent budget overruns in 2026?"
)

SUMMARY_PROMPTS = [
    "What is 2+2?",
    "Is Paris in France? Yes or no.",
    "Summarize in one word: The sky is blue.",
    "Convert 100cm to meters.",
    "What color is a banana?",
]


class VirtualClock:
    """Deterministic virtual clock for simulating spaced multi-minute traffic."""

    def __init__(self, start_time: Optional[datetime] = None) -> None:
        self.current = start_time or (datetime.now(timezone.utc) - timedelta(minutes=9, seconds=30))

    def advance(self, seconds: int) -> str:
        self.current = self.current + timedelta(seconds=seconds)
        return self.current.isoformat()


def _deterministic_embedding(text: str) -> list[float]:
    """Generate a deterministic, unit-normalized 768-dim embedding from text hash."""
    digest = hashlib.sha256((text or "").encode("utf-8")).digest()
    raw = [((digest[i % len(digest)] / 255.0) * 2.0 - 1.0) for i in range(768)]
    norm = math.sqrt(sum(v * v for v in raw)) or 1.0
    return [v / norm for v in raw]


async def _local_deterministic_provider(
    messages: list[dict[str, str]], max_tokens: Optional[int]
) -> dict[str, Any]:
    prompt_text = " ".join(m.get("content", "") for m in messages).strip()
    tokens_in = max(12, len(prompt_text.split()) * 2)
    tokens_out = min(max_tokens or 100, 42)
    return {
        "content": f"[Simulated deterministic response] Processed: {prompt_text[:60]}",
        "tokens_in": tokens_in,
        "tokens_out": tokens_out,
        "served_model": "local-deterministic-sim",
    }


async def run_victim_simulation(
    speed: SimSpeed = "Instant",
    run_id: Optional[str] = None,
) -> dict[str, Any]:
    """
    Simulate research-bot (5-call loop) and summary-bot (5 trivial prompts)
    through the real gateway policy engine using a virtual clock and deterministic provider.
    """
    sim_run_id = run_id or f"demo-{uuid.uuid4().hex[:8]}"
    clock = VirtualClock()
    rng = random.Random(42)

    sleep_scale = 0.0 if speed == "Instant" else (0.01 if speed == "120x" else 0.15)

    counts = {"allowed": 0, "downgraded": 0, "blocked": 0, "failed": 0}

    # 1. SummaryBot: 5 trivial prompts over first ~5 minutes
    summary_steps = [0, 75, 75, 75, 75]
    for idx, prompt in enumerate(SUMMARY_PROMPTS):
        ts = clock.advance(summary_steps[idx])
        if sleep_scale > 0:
            await asyncio.sleep(sleep_scale)
        try:
            body = ChatCompletionRequest(
                model="gpt-4o",
                messages=[ChatMessage(role="user", content=prompt)],
                max_tokens=100,
            )
            status_code, _, meta = await evaluate_policy_and_dispatch(
                body=body,
                agent_id="summary-bot",
                task_id=f"summary-task-{idx + 1}",
                run_id=sim_run_id,
                timestamp=ts,
                latency_override_ms=rng.randint(120, 850),
                provider_fn=_local_deterministic_provider,
                embedding_override=_deterministic_embedding(f"user: {prompt}"),
            )
            if status_code == 200:
                outcome = meta.get("outcome", "allowed")
                if outcome == "downgraded":
                    counts["downgraded"] += 1
                else:
                    counts["allowed"] += 1
            elif status_code == 429:
                counts["blocked"] += 1
            else:
                counts["failed"] += 1
        except Exception:
            counts["failed"] += 1

    # 2. ResearchBot: 5 identical calls spaced 45s apart (within 5-min window -> 3 allowed, 2 blocked)
    for idx in range(5):
        ts = clock.advance(45)
        if sleep_scale > 0:
            await asyncio.sleep(sleep_scale)
        try:
            body = ChatCompletionRequest(
                model="gpt-4o",
                messages=[ChatMessage(role="user", content=RESEARCH_PROMPT)],
                max_tokens=100,
            )
            status_code, _, meta = await evaluate_policy_and_dispatch(
                body=body,
                agent_id="research-bot",
                task_id=f"research-loop-{idx + 1}",
                run_id=sim_run_id,
                timestamp=ts,
                latency_override_ms=rng.randint(120, 850),
                provider_fn=_local_deterministic_provider,
                embedding_override=_deterministic_embedding(f"user: {RESEARCH_PROMPT}"),
            )
            if status_code == 200:
                outcome = meta.get("outcome", "allowed")
                if outcome == "downgraded":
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
