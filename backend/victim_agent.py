import asyncio
import random
from datetime import datetime, timedelta, timezone

import httpx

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


async def _send_proxy_call(
    client: httpx.AsyncClient,
    target_url: str,
    agent_id: str,
    task_id: str,
    prompt: str,
    offset_seconds: int,
) -> None:
    demo_ts = (datetime.now(timezone.utc) - timedelta(seconds=offset_seconds)).isoformat()
    demo_latency = str(random.randint(120, 850))
    try:
        await client.post(
            target_url,
            headers={
                "X-Agent-ID": agent_id,
                "X-Task-ID": task_id,
                "X-Demo-Timestamp": demo_ts,
                "X-Demo-Latency-Ms": demo_latency,
            },
            json={
                "model": "gpt-4o",
                "messages": [{"role": "user", "content": prompt}],
                "max_tokens": 100,
            },
        )
    except Exception:
        pass


async def _run_research_bot(client: httpx.AsyncClient, target_url: str) -> None:
    offsets = [200, 155, 110, 65, 20]
    for idx, offset in enumerate(offsets):
        await _send_proxy_call(
            client,
            target_url,
            "research-bot",
            f"research-loop-{idx + 1}",
            RESEARCH_PROMPT,
            offset,
        )


async def run_victim_simulation(base_url: str) -> None:
    """
    Send real HTTP POST requests through the BurnBrake proxy to simulate:
    1. research-bot: 5 identical calls on gpt-4o (runaway loop + circuit breaker).
    2. summary-bot: 5 trivial prompts on gpt-4o concurrently (overprovisioned model).
    """
    target_url = f"{base_url.rstrip('/')}/proxy/v1/chat/completions"
    summary_offsets = [570, 490, 410, 330, 250]

    async with httpx.AsyncClient(timeout=30.0) as client:
        summary_tasks = [
            _send_proxy_call(
                client,
                target_url,
                "summary-bot",
                f"summary-task-{idx + 1}",
                prompt,
                summary_offsets[idx],
            )
            for idx, prompt in enumerate(SUMMARY_PROMPTS)
        ]
        await asyncio.gather(_run_research_bot(client, target_url), *summary_tasks)
