import time
import uuid
from typing import Any, Optional

import litellm
from fastapi import APIRouter, BackgroundTasks, Header
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

litellm.drop_params = True

from database import (
    count_calls_last_minute,
    count_recent_similar_calls,
    get_agent_spend,
    get_policy,
    increment_blocked_calls,
    insert_call,
    trip_circuit_policy,
)
from embeddings import get_embedding

router = APIRouter()

CHEAP_KEYWORDS = ("mini", "flash", "lite")


class ChatMessage(BaseModel):
    role: str
    content: str


class ChatCompletionRequest(BaseModel):
    model: str = "gpt-4o"
    messages: list[ChatMessage] = Field(default_factory=list)
    max_tokens: Optional[int] = None


def _is_cheap_model(model_name: str) -> bool:
    lowered = (model_name or "").lower()
    return any(kw in lowered for kw in CHEAP_KEYWORDS)


def _compute_simulated_cost(model_name: str, tokens_in: int, tokens_out: int) -> float:
    if _is_cheap_model(model_name):
        return (tokens_in * 0.15 / 1_000_000.0) + (tokens_out * 0.60 / 1_000_000.0)
    return (tokens_in * 2.50 / 1_000_000.0) + (tokens_out * 10.00 / 1_000_000.0)


def _extract_prompt_text(messages: list[ChatMessage]) -> str:
    if not messages:
        return ""
    return "\n".join(f"{m.role}: {m.content}" for m in messages).strip()


def _log_blocked_call(
    agent_id: str,
    task_id: str,
    prompt_text: str,
    requested_model: str,
    saved_usd: float,
    latency_ms: int,
    demo_timestamp: Optional[str],
) -> None:
    """Background task: increment blocked_calls and log blocked call for analytics."""
    try:
        increment_blocked_calls(agent_id)
        insert_call(
            {
                "agent_id": agent_id,
                "task_id": task_id,
                "prompt": prompt_text,
                "response": "[BLOCKED BY BURNBRAKE]",
                "model": requested_model,
                "tokens_in": 0,
                "tokens_out": 0,
                "cost_usd": 0.0,
                "saved_usd": round(saved_usd, 8),
                "is_blocked": True,
                "latency_ms": latency_ms,
                "embedding": None,
                "timestamp": demo_timestamp,
            }
        )
    except Exception:
        pass


def _log_and_check_circuit(
    agent_id: str,
    task_id: str,
    prompt_text: str,
    response_text: str,
    effective_model: str,
    tokens_in: int,
    tokens_out: int,
    cost_usd: float,
    saved_usd: float,
    latency_ms: int,
    demo_timestamp: Optional[str],
) -> None:
    """Background task: embed prompt, persist call, and auto-trip circuit breaker at >= 3 repeats."""
    try:
        embedding = get_embedding(prompt_text)
        insert_call(
            {
                "agent_id": agent_id,
                "task_id": task_id,
                "prompt": prompt_text,
                "response": response_text,
                "model": effective_model,
                "tokens_in": tokens_in,
                "tokens_out": tokens_out,
                "cost_usd": cost_usd,
                "saved_usd": saved_usd,
                "is_blocked": False,
                "latency_ms": latency_ms,
                "embedding": embedding,
                "timestamp": demo_timestamp,
            }
        )
        similar_count = count_recent_similar_calls(agent_id, embedding, minutes=5)
        if similar_count >= 3:
            trip_circuit_policy(agent_id)
    except Exception:
        # Never crash background logging
        pass


@router.post("/proxy/v1/chat/completions")
async def proxy_chat_completions(
    body: ChatCompletionRequest,
    background_tasks: BackgroundTasks,
    x_agent_id: Optional[str] = Header(default="default-agent", alias="X-Agent-ID"),
    x_task_id: Optional[str] = Header(default="default-task", alias="X-Task-ID"),
    x_demo_timestamp: Optional[str] = Header(default=None, alias="X-Demo-Timestamp"),
    x_demo_latency_ms: Optional[int] = Header(default=None, alias="X-Demo-Latency-Ms"),
):
    agent_id = (x_agent_id or "default-agent").strip() or "default-agent"
    task_id = (x_task_id or "default-task").strip() or "default-task"
    prompt_text = _extract_prompt_text(body.messages)
    est_tokens_in = max(10, len(prompt_text.split()))
    est_avoided_cost = max(0.0001, _compute_simulated_cost(body.model, est_tokens_in, 40))
    blocked_latency = int(x_demo_latency_ms) if x_demo_latency_ms is not None else 12

    policy = get_policy(agent_id)
    if policy.get("is_paused"):
        background_tasks.add_task(
            _log_blocked_call,
            agent_id,
            task_id,
            prompt_text,
            body.model,
            est_avoided_cost,
            blocked_latency,
            x_demo_timestamp,
        )
        return JSONResponse(
            status_code=429,
            content={"error": "Agent service paused by operator"},
        )

    if policy.get("circuit_open"):
        background_tasks.add_task(
            _log_blocked_call,
            agent_id,
            task_id,
            prompt_text,
            body.model,
            est_avoided_cost,
            blocked_latency,
            x_demo_timestamp,
        )
        return JSONResponse(
            status_code=429,
            content={
                "error": "BurnBrake Circuit Breaker: Runaway loop halted for this agent."
            },
        )

    budget_limit = float(policy.get("budget_limit_usd", 1.0))
    if get_agent_spend(agent_id) >= budget_limit:
        background_tasks.add_task(
            _log_blocked_call,
            agent_id,
            task_id,
            prompt_text,
            body.model,
            est_avoided_cost,
            blocked_latency,
            x_demo_timestamp,
        )
        return JSONResponse(
            status_code=429,
            content={"error": "Agent budget cap exceeded"},
        )

    rate_limit_rpm = int(policy.get("rate_limit_rpm", 30))
    if count_calls_last_minute(agent_id) >= rate_limit_rpm:
        background_tasks.add_task(
            _log_blocked_call,
            agent_id,
            task_id,
            prompt_text,
            body.model,
            est_avoided_cost,
            blocked_latency,
            x_demo_timestamp,
        )
        return JSONResponse(
            status_code=429,
            content={"error": "Rate limit exceeded (RPM)"},
        )

    effective_model = (
        "gemini-3.5-flash-lite" if policy.get("auto_downgrade") else body.model
    )

    litellm_messages = [{"role": m.role, "content": m.content} for m in body.messages]
    if not litellm_messages:
        litellm_messages = [{"role": "user", "content": "Hello"}]

    completion_kwargs: dict[str, Any] = {
        "model": "gemini/gemini-3.5-flash-lite",
        "messages": litellm_messages,
        "num_retries": 1,
    }
    if body.max_tokens is not None:
        completion_kwargs["max_tokens"] = body.max_tokens

    start_ns = time.perf_counter_ns()
    response = litellm.completion(**completion_kwargs)
    measured_latency_ms = int((time.perf_counter_ns() - start_ns) / 1_000_000)
    latency_ms = int(x_demo_latency_ms) if x_demo_latency_ms is not None else measured_latency_ms

    assistant_content = ""
    if getattr(response, "choices", None):
        assistant_content = response.choices[0].message.content or ""

    usage = getattr(response, "usage", None)
    tokens_in = int(getattr(usage, "prompt_tokens", 0) or 0)
    tokens_out = int(getattr(usage, "completion_tokens", 0) or 0)
    if tokens_in == 0 and prompt_text:
        tokens_in = max(1, len(prompt_text.split()))
    if tokens_out == 0 and assistant_content:
        tokens_out = max(1, len(assistant_content.split()))

    cost_usd = _compute_simulated_cost(effective_model, tokens_in, tokens_out)
    requested_cost = _compute_simulated_cost(body.model, tokens_in, tokens_out)
    saved_usd = max(0.0, requested_cost - cost_usd) if effective_model != body.model else 0.0

    background_tasks.add_task(
        _log_and_check_circuit,
        agent_id=agent_id,
        task_id=task_id,
        prompt_text=prompt_text,
        response_text=assistant_content,
        effective_model=effective_model,
        tokens_in=tokens_in,
        tokens_out=tokens_out,
        cost_usd=round(cost_usd, 8),
        saved_usd=round(saved_usd, 8),
        latency_ms=latency_ms,
        demo_timestamp=x_demo_timestamp,
    )

    return {
        "id": f"chatcmpl-{uuid.uuid4().hex[:12]}",
        "choices": [{"message": {"role": "assistant", "content": assistant_content}}],
        "usage": {
            "prompt_tokens": tokens_in,
            "completion_tokens": tokens_out,
        },
    }
