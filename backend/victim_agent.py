import asyncio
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


async def run_victim_simulation(base_url: str) -> None:
    """
    Send real HTTP POST requests through the BurnBrake proxy to simulate:
    1. research-bot: 5 identical calls on gpt-4o (runaway loop + circuit breaker).
    2. summary-bot: 5 trivial prompts on gpt-4o (overprovisioned expensive model).
    """
    target_url = f"{base_url.rstrip('/')}/proxy/v1/chat/completions"

    async with httpx.AsyncClient(timeout=30.0) as client:
        # 1. ResearchBot loop simulation
        for idx in range(5):
            try:
                await client.post(
                    target_url,
                    headers={
                        "X-Agent-ID": "research-bot",
                        "X-Task-ID": f"research-loop-{idx + 1}",
                    },
                    json={
                        "model": "gpt-4o",
                        "messages": [{"role": "user", "content": RESEARCH_PROMPT}],
                    },
                )
            except Exception:
                pass
            await asyncio.sleep(0.4)

        # 2. SummaryBot overprovisioned model simulation
        for idx, prompt in enumerate(SUMMARY_PROMPTS):
            try:
                await client.post(
                    target_url,
                    headers={
                        "X-Agent-ID": "summary-bot",
                        "X-Task-ID": f"summary-task-{idx + 1}",
                    },
                    json={
                        "model": "gpt-4o",
                        "messages": [{"role": "user", "content": prompt}],
                    },
                )
            except Exception:
                pass
            await asyncio.sleep(0.3)
