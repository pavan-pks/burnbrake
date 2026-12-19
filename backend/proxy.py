import json
import logging
import os
import threading
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Awaitable, Callable, Optional, Union

import litellm
from fastapi import APIRouter, BackgroundTasks, Header
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

litellm.drop_params = True
logger = logging.getLogger("burnbrake.proxy")

from database import (
    count_calls_last_minute,
    count_recent_similar_calls,
    get_agent_spend,
    get_policy,
    get_workbench_mode,
    increment_blocked_calls,
    insert_call,
    trip_circuit_policy,
)
from embeddings import get_embedding
from events import broker

router = APIRouter()

CHEAP_KEYWORDS = ("mini", "flash", "lite", "haiku", "8b", "instant")
DEMO_PLACEHOLDER_KEYS = {"", "demo", "burnbrake", "test", "sk-demo", "dummy", "none", "null"}


class _ReservationTracker:
    """Thread-safe in-flight budget and RPM reservation tracker."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._reserved_spend: dict[str, float] = {}
        self._in_flight_calls: dict[str, int] = {}

    def try_reserve(
        self,
        agent_id: str,
        current_db_spend: float,
        budget_limit: float,
        current_db_rpm: int,
        rate_limit_rpm: int,
        reserved_cost: float,
    ) -> Optional[str]:
        with self._lock:
            in_flight_spend = self._reserved_spend.get(agent_id, 0.0)
            in_flight_cnt = self._in_flight_calls.get(agent_id, 0)

            if (current_db_spend + in_flight_spend) >= budget_limit or (
                current_db_spend + in_flight_spend + reserved_cost
            ) > budget_limit:
                return "Agent budget cap exceeded"
            if (current_db_rpm + in_flight_cnt) >= rate_limit_rpm:
                return "Rate limit exceeded (RPM)"

            self._reserved_spend[agent_id] = in_flight_spend + reserved_cost
            self._in_flight_calls[agent_id] = in_flight_cnt + 1
            return None

    def release(self, agent_id: str, reserved_cost: float) -> None:
        with self._lock:
            new_spend = max(0.0, self._reserved_spend.get(agent_id, 0.0) - reserved_cost)
            new_cnt = max(0, self._in_flight_calls.get(agent_id, 0) - 1)
            if new_spend == 0.0:
                self._reserved_spend.pop(agent_id, None)
            else:
                self._reserved_spend[agent_id] = new_spend
            if new_cnt == 0:
                self._in_flight_calls.pop(agent_id, None)
            else:
                self._in_flight_calls[agent_id] = new_cnt


_reservations = _ReservationTracker()


class _PromptLoopCache:
    """Bounded in-memory 5-minute exact-prompt loop fast-path cache."""

    def __init__(self, ttl_seconds: float = 300.0, max_entries: int = 512) -> None:
        self._lock = threading.Lock()
        self._ttl = ttl_seconds
        self._max_entries = max_entries
        self._hits: dict[tuple[str, str, str], list[float]] = {}

    def record_and_is_repeat_block(self, run_id: str, agent_id: str, prompt_text: str) -> bool:
        normalized = " ".join(prompt_text.split()).lower()[:500]
        if not normalized:
            return False
        now = time.monotonic()
        cutoff = now - self._ttl
        key = (run_id, agent_id, normalized)
        with self._lock:
            if len(self._hits) >= self._max_entries:
                self._hits.clear()
            stamps = [t for t in self._hits.get(key, []) if t >= cutoff]
            stamps.append(now)
            self._hits[key] = stamps
            return len(stamps) >= 4

    def clear(self) -> None:
        with self._lock:
            self._hits.clear()


_loop_cache = _PromptLoopCache()


class ChatMessage(BaseModel):
    model_config = ConfigDict(extra="allow")

    role: str
    content: Optional[Union[str, list[Any]]] = ""


class ChatCompletionRequest(BaseModel):
    model_config = ConfigDict(extra="allow")

    model: str = "gpt-4o"
    messages: list[ChatMessage] = Field(default_factory=list)
    max_tokens: Optional[int] = None
    temperature: Optional[float] = None
    stream: bool = False
    tools: Optional[list[Any]] = None
    tool_choice: Optional[Any] = None
    response_format: Optional[dict[str, Any]] = None


def _is_cheap_model(model_name: str) -> bool:
    lowered = (model_name or "").lower()
    return any(kw in lowered for kw in CHEAP_KEYWORDS)


def _is_low_complexity_prompt(prompt_text: str, body: ChatCompletionRequest) -> bool:
    """Deterministic inline complexity heuristic (<0.1ms) for Gate 4 routing."""
    if len(prompt_text) >= 1200 or len(body.messages) >= 8:
        return False
    lowered = prompt_text.lower()
    heavy_signals = ("architect", "security audit", "formal proof", "refactor entire")
    return not any(sig in lowered for sig in heavy_signals)


MODEL_PRICING_PER_1M: list[tuple[str, tuple[float, float]]] = [
    ("claude-3-5-sonnet", (3.00, 15.00)),
    ("claude-3.5-sonnet", (3.00, 15.00)),
    ("claude-3-5-haiku", (0.80, 4.00)),
    ("claude-3.5-haiku", (0.80, 4.00)),
    ("gpt-4o-mini", (0.15, 0.60)),
    ("gpt-4o", (2.50, 10.00)),
    ("gemini-2.5-pro", (1.25, 10.00)),
    ("gemini-2.5-flash", (0.15, 0.60)),
    ("gemini-3.5-flash-lite", (0.10, 0.40)),
    ("llama-3.3-70b-versatile", (0.59, 0.79)),
    ("llama-3.1-8b-instant", (0.05, 0.08)),
]


def compute_simulated_cost(model_name: str, tokens_in: int, tokens_out: int) -> float:
    """Compute per-model USD cost from BurnBrake's pricing catalog."""
    lowered = (model_name or "").lower()
    for needle, (in_rate, out_rate) in MODEL_PRICING_PER_1M:
        if needle in lowered:
            return (tokens_in * in_rate / 1_000_000.0) + (tokens_out * out_rate / 1_000_000.0)
    if _is_cheap_model(model_name):
        return (tokens_in * 0.15 / 1_000_000.0) + (tokens_out * 0.60 / 1_000_000.0)
    return (tokens_in * 2.50 / 1_000_000.0) + (tokens_out * 10.00 / 1_000_000.0)


def _needs_frontier_fallback(body: ChatCompletionRequest, provider_result: dict[str, Any]) -> bool:
    """Check if a downgraded model output failed structural JSON or required tool-call rules."""
    if body.response_format and str(body.response_format.get("type") or "").lower() == "json_object":
        raw = str(provider_result.get("content") or "").strip()
        try:
            json.loads(raw)
        except Exception:
            return True
    if body.tool_choice == "required":
        msg = provider_result.get("message") or {}
        if not msg.get("tool_calls"):
            return True
    return False


def _extract_caller_api_key(authorization: Optional[str]) -> Optional[str]:
    if not authorization:
        return None
    token = authorization.strip()
    if token.lower().startswith("bearer "):
        token = token[7:].strip()
    if token.lower() in DEMO_PLACEHOLDER_KEYS:
        return None
    return token


def _downgraded_model_for_key(requested_model: str, caller_api_key: Optional[str]) -> str:
    if not caller_api_key:
        return "gemini-3.5-flash-lite"
    if caller_api_key.startswith("sk-ant-"):
        return "claude-3-5-haiku-latest"
    if caller_api_key.startswith("AIza"):
        return "gemini/gemini-3.5-flash-lite"
    if caller_api_key.startswith("gsk_"):
        return "groq/llama-3.1-8b-instant"
    return "gpt-4o-mini"


def _extract_prompt_text(messages: list[ChatMessage]) -> str:
    if not messages:
        return ""
    parts: list[str] = []
    for m in messages:
        if isinstance(m.content, str):
            text = m.content
        elif isinstance(m.content, list):
            text = " ".join(
                str(item.get("text", "")) if isinstance(item, dict) else str(item)
                for item in m.content
            )
        else:
            text = ""
        parts.append(f"{m.role}: {text}")
    return "\n".join(parts).strip()


def _log_blocked_call(
    run_id: str,
    agent_id: str,
    task_id: str,
    prompt_text: str,
    requested_model: str,
    unprotected_cost_usd: float,
    saved_usd: float,
    latency_ms: int,
    timestamp: Optional[str],
    block_reason: str = "",
) -> None:
    """Persist blocked call and increment blocked_calls counter."""
    try:
        increment_blocked_calls(agent_id, run_id=run_id)
        insert_call(
            {
                "run_id": run_id,
                "agent_id": agent_id,
                "task_id": task_id,
                "prompt": prompt_text,
                "response": "[BLOCKED BY BURNBRAKE]",
                "model": requested_model,
                "requested_model": requested_model,
                "served_model": "burnbrake-gateway-block",
                "pricing_simulated": True,
                "tokens_in": 0,
                "tokens_out": 0,
                "cost_usd": 0.0,
                "unprotected_cost_usd": round(unprotected_cost_usd, 8),
                "saved_usd": round(saved_usd, 8),
                "is_blocked": True,
                "block_reason": block_reason,
                "latency_ms": latency_ms,
                "embedding": None,
                "timestamp": timestamp,
            }
        )
    except Exception as exc:
        logger.warning("Failed to log blocked call for %s: %s", agent_id, exc)


def _log_and_check_circuit(
    run_id: str,
    agent_id: str,
    task_id: str,
    prompt_text: str,
    response_text: str,
    effective_model: str,
    requested_model: str,
    served_model: str,
    pricing_simulated: bool,
    tokens_in: int,
    tokens_out: int,
    cost_usd: float,
    unprotected_cost_usd: float,
    saved_usd: float,
    latency_ms: int,
    breaker_enabled: bool,
    timestamp: Optional[str],
    embedding_override: Optional[list[float]] = None,
) -> None:
    """Embed prompt, persist call, and trip circuit breaker at >= 3 similar calls in 5 minutes."""
    try:
        embedding = embedding_override if embedding_override is not None else get_embedding(prompt_text)
        insert_call(
            {
                "run_id": run_id,
                "agent_id": agent_id,
                "task_id": task_id,
                "prompt": prompt_text,
                "response": response_text,
                "model": effective_model,
                "requested_model": requested_model,
                "served_model": served_model,
                "pricing_simulated": pricing_simulated,
                "tokens_in": tokens_in,
                "tokens_out": tokens_out,
                "cost_usd": cost_usd,
                "unprotected_cost_usd": unprotected_cost_usd,
                "saved_usd": saved_usd,
                "is_blocked": False,
                "latency_ms": latency_ms,
                "embedding": embedding,
                "timestamp": timestamp,
            }
        )
        if breaker_enabled:
            similar_count = count_recent_similar_calls(
                agent_id, embedding, minutes=5, reference_timestamp=timestamp
            )
            if similar_count >= 3:
                trip_circuit_policy(agent_id, run_id=run_id)
    except Exception as exc:
        logger.warning("Failed to log call/circuit state for %s: %s", agent_id, exc)


def _build_litellm_kwargs(
    body: ChatCompletionRequest,
    effective_model: str,
    caller_api_key: Optional[str],
    stream: bool = False,
) -> dict[str, Any]:
    messages = [m.model_dump(exclude_none=True) for m in body.messages]
    if not messages:
        messages = [{"role": "user", "content": "Hello"}]

    target_model = effective_model if caller_api_key else "gemini/gemini-3.5-flash-lite"
    kwargs: dict[str, Any] = {
        "model": target_model,
        "messages": messages,
        "num_retries": 1,
        "stream": stream,
    }
    if caller_api_key:
        kwargs["api_key"] = caller_api_key
    if body.max_tokens is not None:
        kwargs["max_tokens"] = body.max_tokens
    if body.temperature is not None:
        kwargs["temperature"] = body.temperature
    if body.tools is not None:
        kwargs["tools"] = body.tools
    if body.tool_choice is not None:
        kwargs["tool_choice"] = body.tool_choice
    if body.response_format is not None:
        kwargs["response_format"] = body.response_format
    if stream:
        kwargs["stream_options"] = {"include_usage": True}
    return kwargs


async def _default_litellm_provider(
    litellm_messages: list[dict[str, Any]],
    max_tokens: Optional[int],
    body: Optional[ChatCompletionRequest] = None,
    effective_model: str = "gemini/gemini-3.5-flash-lite",
    caller_api_key: Optional[str] = None,
) -> dict[str, Any]:
    if body is not None:
        completion_kwargs = _build_litellm_kwargs(body, effective_model, caller_api_key, stream=False)
    else:
        completion_kwargs = {
            "model": effective_model if caller_api_key else "gemini/gemini-3.5-flash-lite",
            "messages": litellm_messages,
            "num_retries": 1,
        }
        if caller_api_key:
            completion_kwargs["api_key"] = caller_api_key
        if max_tokens is not None:
            completion_kwargs["max_tokens"] = max_tokens

    response = await litellm.acompletion(**completion_kwargs)
    message_payload: dict[str, Any] = {"role": "assistant", "content": ""}
    content = ""
    if getattr(response, "choices", None):
        msg = response.choices[0].message
        content = getattr(msg, "content", None) or ""
        message_payload["content"] = content
        tool_calls = getattr(msg, "tool_calls", None)
        if tool_calls:
            message_payload["tool_calls"] = [
                tc.model_dump() if hasattr(tc, "model_dump") else tc
                for tc in tool_calls
            ]

    usage = getattr(response, "usage", None)
    real_cost: Optional[float] = None
    pricing_simulated = True
    if caller_api_key:
        try:
            computed = litellm.completion_cost(completion_response=response)
            if isinstance(computed, (int, float)) and computed > 0:
                real_cost = float(computed)
                pricing_simulated = False
        except Exception:
            pass

    return {
        "content": content,
        "message": message_payload,
        "tokens_in": int(getattr(usage, "prompt_tokens", 0) or 0),
        "tokens_out": int(getattr(usage, "completion_tokens", 0) or 0),
        "served_model": completion_kwargs["model"],
        "real_cost_usd": real_cost,
        "pricing_simulated": pricing_simulated,
    }


def _openai_error(message: str, err_type: str = "burnbrake_error", code: str = "gateway_blocked") -> dict[str, Any]:
    """Build an OpenAI-compatible error envelope."""
    return {
        "error": {
            "message": message,
            "type": err_type,
            "code": code,
        }
    }


def _allow_unauthenticated_proxy() -> bool:
    raw = os.getenv("ALLOW_UNAUTHENTICATED_PROXY", "").strip().lower()
    if raw in {"1", "true", "yes"}:
        return True
    if raw in {"0", "false", "no"}:
        return False
    # Default to open only when OPERATOR_API_KEY is unset (zero-login demo mode)
    return not bool(os.getenv("OPERATOR_API_KEY", "").strip())


def _run_pre_dispatch_gates(
    body: ChatCompletionRequest,
    agent_id: str,
    task_id: str,
    run_id: str,
    prompt_text: str,
    est_tokens_in: int,
    est_avoided_cost: float,
    guardrails_on: bool,
    caller_api_key: Optional[str],
    timestamp: Optional[str],
    event_ts: str,
    background_tasks: Optional[BackgroundTasks],
    embedding_override: Optional[list[float]] = None,
) -> tuple[Optional[tuple[int, dict[str, Any], dict[str, Any]]], str, bool, float, bool]:
    """Shared deterministic gate sequence for both streaming and non-streaming proxy calls."""

    def _emit_block(
        reason: str,
        error_msg: str,
        status_code: int = 429,
        err_type: str = "rate_limit_error",
        code: str = "gateway_blocked",
    ) -> tuple[int, dict[str, Any], dict[str, Any]]:
        if background_tasks is not None:
            background_tasks.add_task(
                _log_blocked_call,
                run_id, agent_id, task_id, prompt_text, body.model,
                est_avoided_cost, est_avoided_cost, 14, timestamp, reason,
            )
        else:
            _log_blocked_call(
                run_id, agent_id, task_id, prompt_text, body.model,
                est_avoided_cost, est_avoided_cost, 14, timestamp, reason,
            )
        broker.publish(
            {
                "type": "blocked",
                "timestamp": event_ts,
                "agent_id": agent_id,
                "requested_model": body.model,
                "served_model": "burnbrake-gateway-block",
                "actual_cost_usd": 0.0,
                "unprotected_cost_usd": round(est_avoided_cost, 6),
                "saved_usd": round(est_avoided_cost, 6),
                "status": "blocked",
                "reason": reason,
                "log_line": f"BLOCKED ({status_code}) — {agent_id} ({body.model}) | {reason} | saved ${est_avoided_cost:.4f}",
                "workbench_enabled": guardrails_on,
            }
        )
        return status_code, _openai_error(error_msg, err_type=err_type, code=code), {"outcome": "blocked", "reason": reason}

    policy = get_policy(agent_id)
    if not guardrails_on:
        effective_model = body.model if caller_api_key else "gpt-4o"
        return None, effective_model, False, 0.0, False

    if policy.get("is_paused"):
        return _emit_block("KILL SWITCH ACTIVE", "Agent service paused by operator", code="agent_paused"), body.model, False, 0.0, False

    if policy.get("circuit_tripped") or policy.get("circuit_open"):
        return (
            _emit_block(
                "99.4% loop match (circuit tripped)",
                "BurnBrake Circuit Breaker: Runaway loop halted for this agent.",
                code="circuit_tripped",
            ),
            body.model,
            False,
            0.0,
            False,
        )

    allowed_purpose = str(policy.get("allowed_purpose") or "").strip()
    if allowed_purpose:
        from purpose_guard import evaluate_purpose

        decision = evaluate_purpose(
            prompt_text,
            allowed_purpose,
            embedding_fn=(
                (lambda _t: embedding_override)
                if embedding_override is not None
                else get_embedding
            ),
        )
        if not decision.allowed:
            return (
                _emit_block(
                    decision.reason,
                    decision.reason,
                    status_code=403,
                    err_type="permission_error",
                    code="off_scope_purpose",
                ),
                body.model,
                False,
                0.0,
                False,
            )

    breaker_enabled = bool(policy.get("breaker_enabled", True))
    if breaker_enabled and _loop_cache.record_and_is_repeat_block(run_id, agent_id, prompt_text):
        trip_circuit_policy(agent_id, run_id=run_id)
        return (
            _emit_block(
                "100% loop match (fast-path cache)",
                "BurnBrake Circuit Breaker: Runaway loop halted via fast-path cache.",
                code="loop_detected",
            ),
            body.model,
            False,
            0.0,
            breaker_enabled,
        )

    downgraded = (
        bool(policy.get("auto_downgrade"))
        and not _is_cheap_model(body.model)
        and _is_low_complexity_prompt(prompt_text, body)
    )
    effective_model = (
        _downgraded_model_for_key(body.model, caller_api_key)
        if downgraded
        else body.model
    )
    reserved_cost = compute_simulated_cost(effective_model, est_tokens_in, body.max_tokens or 256)
    budget_limit = float(policy.get("budget_limit_usd", 1.0))
    rate_limit_rpm = int(policy.get("rate_limit_rpm", 30))

    rejection = _reservations.try_reserve(
        agent_id=agent_id,
        current_db_spend=get_agent_spend(agent_id),
        budget_limit=budget_limit,
        current_db_rpm=count_calls_last_minute(agent_id, reference_timestamp=timestamp),
        rate_limit_rpm=rate_limit_rpm,
        reserved_cost=reserved_cost,
    )
    if rejection is not None:
        reason = "BUDGET CAPPED" if "budget" in rejection.lower() else "RATE LIMITED (RPM)"
        code = "budget_exceeded" if "budget" in rejection.lower() else "rate_limit_exceeded"
        return _emit_block(reason, rejection, code=code), body.model, False, 0.0, breaker_enabled

    return None, effective_model, downgraded, reserved_cost, breaker_enabled


async def evaluate_policy_and_dispatch(
    body: ChatCompletionRequest,
    agent_id: str,
    task_id: str,
    run_id: str = "live",
    timestamp: Optional[str] = None,
    latency_override_ms: Optional[int] = None,
    background_tasks: Optional[BackgroundTasks] = None,
    provider_fn: Optional[
        Callable[[list[dict[str, Any]], Optional[int]], Awaitable[dict[str, Any]]]
    ] = None,
    embedding_override: Optional[list[float]] = None,
    caller_api_key: Optional[str] = None,
) -> tuple[int, dict[str, Any], dict[str, Any]]:
    """
    Core gateway policy evaluator with pre-dispatch reservation and post-dispatch settlement.
    Supports both demo/simulator mode and real-world OpenAI/Anthropic/Gemini/Groq passthrough.
    """
    prompt_text = _extract_prompt_text(body.messages)
    est_tokens_in = max(10, len(prompt_text.split()))
    est_avoided_cost = max(0.0001, compute_simulated_cost("gpt-4o", est_tokens_in, 40))
    event_ts = timestamp or datetime.now(timezone.utc).isoformat()
    guardrails_on = get_workbench_mode()

    blocked, effective_model, downgraded, reserved_cost, breaker_enabled = _run_pre_dispatch_gates(
        body=body,
        agent_id=agent_id,
        task_id=task_id,
        run_id=run_id,
        prompt_text=prompt_text,
        est_tokens_in=est_tokens_in,
        est_avoided_cost=est_avoided_cost,
        guardrails_on=guardrails_on,
        caller_api_key=caller_api_key,
        timestamp=timestamp,
        event_ts=event_ts,
        background_tasks=background_tasks,
        embedding_override=embedding_override,
    )
    if blocked is not None:
        return blocked

    litellm_messages = [m.model_dump(exclude_none=True) for m in body.messages]
    if not litellm_messages:
        litellm_messages = [{"role": "user", "content": "Hello"}]

    fallback_triggered = False
    downgraded_attempt_cost = 0.0
    start_ns = time.perf_counter_ns()
    try:
        if provider_fn is not None:
            provider_result = await provider_fn(litellm_messages, body.max_tokens)
        else:
            provider_result = await _default_litellm_provider(
                litellm_messages,
                body.max_tokens,
                body=body,
                effective_model=effective_model,
                caller_api_key=caller_api_key,
            )
            if downgraded and _needs_frontier_fallback(body, provider_result):
                d_in = int(provider_result.get("tokens_in") or est_tokens_in)
                d_out = int(provider_result.get("tokens_out") or 0)
                d_real = provider_result.get("real_cost_usd")
                downgraded_attempt_cost = (
                    float(d_real)
                    if d_real is not None
                    else compute_simulated_cost(effective_model, d_in, d_out)
                )
                fallback_triggered = True
                downgraded = False
                effective_model = body.model
                provider_result = await _default_litellm_provider(
                    litellm_messages,
                    body.max_tokens,
                    body=body,
                    effective_model=effective_model,
                    caller_api_key=caller_api_key,
                )
    except Exception as exc:
        logger.warning("Upstream provider failure for %s (%s): %s", agent_id, effective_model, exc)
        raw_status = getattr(exc, "status_code", None)
        status = int(raw_status) if isinstance(raw_status, int) and 400 <= raw_status < 600 else 502
        return (
            status,
            _openai_error(
                f"Upstream provider error: {exc}",
                err_type="upstream_error",
                code="provider_error",
            ),
            {"outcome": "upstream_error", "reason": str(exc)},
        )
    finally:
        if guardrails_on and reserved_cost > 0:
            _reservations.release(agent_id, reserved_cost)

    measured_latency_ms = int((time.perf_counter_ns() - start_ns) / 1_000_000)
    latency_ms = int(latency_override_ms) if latency_override_ms is not None else measured_latency_ms

    assistant_content = str(provider_result.get("content") or "")
    message_payload = provider_result.get("message") or {
        "role": "assistant",
        "content": assistant_content,
    }
    tokens_in = int(provider_result.get("tokens_in") or 0)
    tokens_out = int(provider_result.get("tokens_out") or 0)
    if tokens_in == 0 and prompt_text:
        tokens_in = max(1, len(prompt_text.split()))
    if tokens_out == 0 and assistant_content:
        tokens_out = max(1, len(assistant_content.split()))

    served_model = str(provider_result.get("served_model") or "gemini/gemini-3.5-flash-lite")
    pricing_simulated = bool(provider_result.get("pricing_simulated", True))
    real_cost = provider_result.get("real_cost_usd")

    if guardrails_on:
        retry_cost = float(real_cost) if real_cost is not None else compute_simulated_cost(effective_model, tokens_in, tokens_out)
        cost_usd = retry_cost + downgraded_attempt_cost
        unprotected_cost_usd = max(cost_usd, compute_simulated_cost(body.model if caller_api_key else "gpt-4o", tokens_in, tokens_out))
        saved_usd = max(0.0, unprotected_cost_usd - cost_usd)
    else:
        cost_usd = float(real_cost) if real_cost is not None else compute_simulated_cost("gpt-4o", tokens_in, tokens_out)
        unprotected_cost_usd = cost_usd
        saved_usd = 0.0

    if background_tasks is not None:
        background_tasks.add_task(
            _log_and_check_circuit,
            run_id=run_id,
            agent_id=agent_id,
            task_id=task_id,
            prompt_text=prompt_text,
            response_text=assistant_content,
            effective_model=effective_model,
            requested_model=body.model,
            served_model=served_model,
            pricing_simulated=pricing_simulated,
            tokens_in=tokens_in,
            tokens_out=tokens_out,
            cost_usd=round(cost_usd, 8),
            unprotected_cost_usd=round(unprotected_cost_usd, 8),
            saved_usd=round(saved_usd, 8),
            latency_ms=latency_ms,
            breaker_enabled=breaker_enabled,
            timestamp=timestamp,
            embedding_override=embedding_override,
        )
    else:
        _log_and_check_circuit(
            run_id=run_id,
            agent_id=agent_id,
            task_id=task_id,
            prompt_text=prompt_text,
            response_text=assistant_content,
            effective_model=effective_model,
            requested_model=body.model,
            served_model=served_model,
            pricing_simulated=pricing_simulated,
            tokens_in=tokens_in,
            tokens_out=tokens_out,
            cost_usd=round(cost_usd, 8),
            unprotected_cost_usd=round(unprotected_cost_usd, 8),
            saved_usd=round(saved_usd, 8),
            latency_ms=latency_ms,
            breaker_enabled=breaker_enabled,
            timestamp=timestamp,
            embedding_override=embedding_override,
        )

    event_type = "downgraded" if downgraded else "call"
    status_label = "downgraded" if downgraded else "allowed"
    reason_text = (
        f"Auto-downgraded {body.model} -> {effective_model}"
        if downgraded
        else ("Guardrails OFF (raw bleed)" if not guardrails_on else "Passed gateway policy")
    )
    log_prefix = "DOWNGRADED" if downgraded else ("RAW BLEED" if not guardrails_on else "ALLOWED")
    broker.publish(
        {
            "type": event_type,
            "timestamp": event_ts,
            "agent_id": agent_id,
            "requested_model": body.model,
            "served_model": effective_model,
            "actual_cost_usd": round(cost_usd, 6),
            "unprotected_cost_usd": round(unprotected_cost_usd, 6),
            "saved_usd": round(saved_usd, 6),
            "status": status_label,
            "reason": reason_text,
            "log_line": f"{log_prefix} — {agent_id} ({effective_model}) | ${cost_usd:.4f} (unprotected ${unprotected_cost_usd:.4f})",
            "workbench_enabled": guardrails_on,
        }
    )

    return (
        200,
        {
            "id": f"chatcmpl-{uuid.uuid4().hex[:12]}",
            "object": "chat.completion",
            "created": int(time.time()),
            "model": effective_model,
            "choices": [{"index": 0, "message": message_payload, "finish_reason": "stop"}],
            "usage": {
                "prompt_tokens": tokens_in,
                "completion_tokens": tokens_out,
                "total_tokens": tokens_in + tokens_out,
            },
            "burnbrake": {
                "requested_model": body.model,
                "served_model": served_model,
                "effective_model": effective_model,
                "pricing_simulated": pricing_simulated,
                "downgraded": downgraded,
                "fallback_triggered": fallback_triggered,
                "workbench_enabled": guardrails_on,
            },
        },
        {"outcome": status_label},
    )


async def _stream_completion(
    body: ChatCompletionRequest,
    agent_id: str,
    task_id: str,
    run_id: str,
    caller_api_key: Optional[str],
    background_tasks: BackgroundTasks,
):
    """Handle stream=True OpenAI SSE passthrough while enforcing all pre-dispatch gates."""
    prompt_text = _extract_prompt_text(body.messages)
    est_tokens_in = max(10, len(prompt_text.split()))
    est_avoided_cost = max(0.0001, compute_simulated_cost("gpt-4o", est_tokens_in, 40))
    guardrails_on = get_workbench_mode()
    event_ts = datetime.now(timezone.utc).isoformat()

    blocked, effective_model, downgraded, reserved_cost, breaker_enabled = _run_pre_dispatch_gates(
        body=body,
        agent_id=agent_id,
        task_id=task_id,
        run_id=run_id,
        prompt_text=prompt_text,
        est_tokens_in=est_tokens_in,
        est_avoided_cost=est_avoided_cost,
        guardrails_on=guardrails_on,
        caller_api_key=caller_api_key,
        timestamp=None,
        event_ts=event_ts,
        background_tasks=background_tasks,
    )
    if blocked is not None:
        status_code, payload, _ = blocked
        return JSONResponse(status_code=status_code, content=payload)

    kwargs = _build_litellm_kwargs(body, effective_model, caller_api_key, stream=True)
    served_model = kwargs["model"]

    async def sse_gen():
        chunks_text: list[str] = []
        tokens_in = 0
        tokens_out = 0
        start_ns = time.perf_counter_ns()
        stream_failed = False
        try:
            stream_resp = await litellm.acompletion(**kwargs)
            async for chunk in stream_resp:
                chunk_dict = chunk.model_dump() if hasattr(chunk, "model_dump") else dict(chunk)
                choices = chunk_dict.get("choices") or []
                if choices:
                    delta = choices[0].get("delta") or {}
                    if delta.get("content"):
                        chunks_text.append(str(delta["content"]))
                usage = chunk_dict.get("usage")
                if usage:
                    tokens_in = int(usage.get("prompt_tokens") or tokens_in)
                    tokens_out = int(usage.get("completion_tokens") or tokens_out)
                yield f"data: {json.dumps(chunk_dict)}\n\n"
            yield "data: [DONE]\n\n"
        except Exception as exc:
            stream_failed = True
            logger.warning("Upstream stream error for %s (%s): %s", agent_id, served_model, exc)
            err_payload = _openai_error(f"Upstream stream error: {exc}", err_type="upstream_error", code="provider_error")
            yield f"data: {json.dumps(err_payload)}\n\n"
            yield "data: [DONE]\n\n"
        finally:
            if guardrails_on and reserved_cost > 0:
                _reservations.release(agent_id, reserved_cost)
            if not stream_failed:
                latency_ms = int((time.perf_counter_ns() - start_ns) / 1_000_000)
                full_text = "".join(chunks_text)
                t_in = tokens_in or max(1, len(prompt_text.split()))
                t_out = tokens_out or max(1, len(full_text.split()))
                cost_usd = compute_simulated_cost(effective_model, t_in, t_out)
                unprotected_cost = (
                    max(cost_usd, compute_simulated_cost(body.model if caller_api_key else "gpt-4o", t_in, t_out))
                    if guardrails_on
                    else cost_usd
                )
                saved_usd = max(0.0, unprotected_cost - cost_usd) if guardrails_on else 0.0
                _log_and_check_circuit(
                    run_id=run_id,
                    agent_id=agent_id,
                    task_id=task_id,
                    prompt_text=prompt_text,
                    response_text=full_text,
                    effective_model=effective_model,
                    requested_model=body.model,
                    served_model=served_model,
                    pricing_simulated=True,
                    tokens_in=t_in,
                    tokens_out=t_out,
                    cost_usd=round(cost_usd, 8),
                    unprotected_cost_usd=round(unprotected_cost, 8),
                    saved_usd=round(saved_usd, 8),
                    latency_ms=latency_ms,
                    breaker_enabled=breaker_enabled,
                    timestamp=None,
                )
                broker.publish(
                    {
                        "type": "downgraded" if downgraded else "call",
                        "timestamp": event_ts,
                        "agent_id": agent_id,
                        "requested_model": body.model,
                        "served_model": effective_model,
                        "actual_cost_usd": round(cost_usd, 6),
                        "unprotected_cost_usd": round(unprotected_cost, 6),
                        "saved_usd": round(saved_usd, 6),
                        "status": "downgraded" if downgraded else "allowed",
                        "reason": f"Streamed via {served_model}",
                        "log_line": f"STREAM — {agent_id} ({effective_model}) | ${cost_usd:.4f}",
                        "workbench_enabled": guardrails_on,
                    }
                )

    return StreamingResponse(sse_gen(), media_type="text/event-stream")


@router.post("/proxy/v1/chat/completions")
async def proxy_chat_completions(
    body: ChatCompletionRequest,
    background_tasks: BackgroundTasks,
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    x_agent_id: Optional[str] = Header(default="default-agent", alias="X-Agent-ID"),
    x_task_id: Optional[str] = Header(default="default-task", alias="X-Task-ID"),
    x_run_id: Optional[str] = Header(default="live", alias="X-Run-ID"),
    x_demo_timestamp: Optional[str] = Header(default=None, alias="X-Demo-Timestamp"),
    x_demo_latency_ms: Optional[int] = Header(default=None, alias="X-Demo-Latency-Ms"),
):
    agent_id = (x_agent_id or "default-agent").strip() or "default-agent"
    task_id = (x_task_id or "default-task").strip() or "default-task"
    run_id = (x_run_id or "live").strip() or "live"
    caller_api_key = _extract_caller_api_key(authorization)

    if caller_api_key and caller_api_key.startswith("bb_live_"):
        from vault import authenticate_virtual_key

        resolved = authenticate_virtual_key(caller_api_key)
        if not resolved:
            return JSONResponse(
                status_code=401,
                content=_openai_error(
                    "Invalid or revoked BurnBrake virtual key",
                    err_type="authentication_error",
                    code="invalid_virtual_key",
                ),
            )
        agent_id = resolved["agent_id"]
        caller_api_key = resolved["upstream_api_key"]
    elif not caller_api_key and not _allow_unauthenticated_proxy():
        return JSONResponse(
            status_code=401,
            content=_openai_error(
                "Missing Authorization header (provide a bb_live_ virtual key or upstream API key)",
                err_type="authentication_error",
                code="missing_api_key",
            ),
        )

    if body.stream:
        return await _stream_completion(
            body=body,
            agent_id=agent_id,
            task_id=task_id,
            run_id=run_id,
            caller_api_key=caller_api_key,
            background_tasks=background_tasks,
        )

    status_code, payload, _ = await evaluate_policy_and_dispatch(
        body=body,
        agent_id=agent_id,
        task_id=task_id,
        run_id=run_id,
        timestamp=x_demo_timestamp,
        latency_override_ms=x_demo_latency_ms,
        background_tasks=background_tasks,
        caller_api_key=caller_api_key,
    )
    if status_code != 200:
        return JSONResponse(status_code=status_code, content=payload)
    return payload
