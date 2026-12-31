import asyncio
import concurrent.futures
import json
import logging
import os
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Awaitable, Callable, Optional, Union

import litellm
from fastapi import APIRouter, BackgroundTasks, Header
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

litellm.drop_params = True
logger = logging.getLogger("burnbrake.proxy")
INTERNAL_GATE_TIMEOUT_SECONDS = 2.0


def _run_with_timeout(fn: Callable[[], Any], timeout_s: float) -> Any:
    """Run a synchronous internal gate check with a hard wall-clock timeout."""
    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        fut = pool.submit(fn)
        return fut.result(timeout=timeout_s)

from database import (
    count_calls_last_minute,
    count_recent_similar_calls,
    get_agent_spend,
    get_policy,
    get_pre_dispatch_state,
    get_workbench_mode,
    increment_blocked_calls,
    insert_call,
    trip_circuit_policy,
)
_db_get_policy = get_policy
_db_get_agent_spend = get_agent_spend
_db_count_calls_last_minute = count_calls_last_minute
from embeddings import get_embedding
from events import broker

router = APIRouter()

CHEAP_KEYWORDS = ("mini", "flash", "lite", "haiku", "8b", "instant")
DEMO_PLACEHOLDER_KEYS = {"", "demo", "burnbrake", "test", "sk-demo", "dummy", "none", "null"}


RESERVATION_TTL_S = float(os.getenv("BURNBRAKE_RESERVATION_TTL_S", "120.0"))


@dataclass(frozen=True)
class Reservation:
    token: str
    agent_id: str
    cost: float
    expires_at: float


class _ReservationTracker:
    """Thread-safe in-flight budget and RPM reservation tracker with TTL leases."""

    def __init__(self) -> None:
        self._meta_lock = threading.Lock()
        self._agent_locks: dict[str, threading.Lock] = {}
        self._leases: dict[str, dict[str, Reservation]] = {}

    def _lock_for(self, agent_id: str) -> threading.Lock:
        with self._meta_lock:
            lock = self._agent_locks.get(agent_id)
            if lock is None:
                lock = threading.Lock()
                self._agent_locks[agent_id] = lock
            return lock

    @property
    def _in_flight_calls(self) -> dict[str, int]:
        now_ts = time.monotonic()
        with self._meta_lock:
            agent_ids = list(self._leases.keys())
        counts: dict[str, int] = {}
        for aid in agent_ids:
            with self._lock_for(aid):
                active = [r for r in self._leases.get(aid, {}).values() if r.expires_at > now_ts]
                if active:
                    counts[aid] = len(active)
        return counts

    def clear(self) -> None:
        with self._meta_lock:
            agent_ids = list(self._leases.keys())
        for aid in agent_ids:
            with self._lock_for(aid):
                self._leases.pop(aid, None)

    def _active_totals_unlocked(self, agent_id: str, now_ts: float) -> tuple[float, int]:
        agent_leases = self._leases.get(agent_id)
        if not agent_leases:
            return 0.0, 0
        expired = [tok for tok, res in agent_leases.items() if res.expires_at <= now_ts]
        for tok in expired:
            res = agent_leases.pop(tok, None)
            if res is not None:
                logger.warning(
                    "Reclaimed expired reservation on admission agent=%s token=%s cost_usd=%.6f",
                    agent_id,
                    res.token,
                    res.cost,
                )
        if not agent_leases:
            self._leases.pop(agent_id, None)
            return 0.0, 0
        return sum(r.cost for r in agent_leases.values()), len(agent_leases)

    def reserve(
        self,
        agent_id: str,
        read_state_fn: Callable[[], tuple[float, int]],
        budget_limit: float,
        rate_limit_rpm: int,
        reserved_cost: float,
        ttl_s: Optional[float] = None,
    ) -> tuple[Optional[str], Optional[Reservation]]:
        ttl = float(RESERVATION_TTL_S if ttl_s is None else ttl_s)
        with self._lock_for(agent_id):
            now_ts = time.monotonic()
            current_db_spend, current_db_rpm = read_state_fn()
            in_flight_spend, in_flight_cnt = self._active_totals_unlocked(agent_id, now_ts)

            if (current_db_spend + in_flight_spend) >= budget_limit or (
                current_db_spend + in_flight_spend + reserved_cost
            ) > budget_limit:
                return "Agent budget cap exceeded", None
            if (current_db_rpm + in_flight_cnt) >= rate_limit_rpm:
                return "Rate limit exceeded (RPM)", None

            handle = Reservation(
                token=uuid.uuid4().hex,
                agent_id=agent_id,
                cost=float(reserved_cost),
                expires_at=now_ts + max(0.0, ttl),
            )
            self._leases.setdefault(agent_id, {})[handle.token] = handle
            return None, handle

    def try_reserve(
        self,
        agent_id: str,
        current_db_spend: float,
        budget_limit: float,
        current_db_rpm: int,
        rate_limit_rpm: int,
        reserved_cost: float,
    ) -> Optional[str]:
        rejection, _ = self.reserve(
            agent_id=agent_id,
            read_state_fn=lambda: (current_db_spend, current_db_rpm),
            budget_limit=budget_limit,
            rate_limit_rpm=rate_limit_rpm,
            reserved_cost=reserved_cost,
        )
        return rejection

    def settle(
        self,
        handle: Optional[Reservation],
        persist_fn: Optional[Callable[[], None]] = None,
    ) -> bool:
        if handle is None:
            if persist_fn is not None:
                persist_fn()
            return False
        with self._lock_for(handle.agent_id):
            agent_leases = self._leases.get(handle.agent_id)
            popped = agent_leases.pop(handle.token, None) if agent_leases is not None else None
            if agent_leases is not None and not agent_leases:
                self._leases.pop(handle.agent_id, None)
            if popped is None:
                return False
            if persist_fn is not None:
                persist_fn()
            return True

    def release(self, handle: Optional[Reservation]) -> bool:
        if handle is None:
            return False
        with self._lock_for(handle.agent_id):
            agent_leases = self._leases.get(handle.agent_id)
            popped = agent_leases.pop(handle.token, None) if agent_leases is not None else None
            if agent_leases is not None and not agent_leases:
                self._leases.pop(handle.agent_id, None)
            return popped is not None

    def sweep_expired(self, now: Optional[float] = None) -> int:
        now_ts = time.monotonic() if now is None else float(now)
        with self._meta_lock:
            agent_ids = list(self._leases.keys())
        reclaimed = 0
        for aid in agent_ids:
            with self._lock_for(aid):
                agent_leases = self._leases.get(aid)
                if not agent_leases:
                    continue
                expired_tokens = [tok for tok, res in agent_leases.items() if res.expires_at <= now_ts]
                for tok in expired_tokens:
                    res = agent_leases.pop(tok, None)
                    if res is not None:
                        reclaimed += 1
                        logger.warning(
                            "Reclaimed expired reservation agent=%s token=%s cost_usd=%.6f",
                            aid,
                            res.token,
                            res.cost,
                        )
                if not agent_leases:
                    self._leases.pop(aid, None)
        return reclaimed

    def snapshot(self, now: Optional[float] = None) -> dict[str, dict[str, Any]]:
        now_ts = time.monotonic() if now is None else float(now)
        ttl = float(RESERVATION_TTL_S)
        with self._meta_lock:
            agent_ids = list(self._leases.keys())
        out: dict[str, dict[str, Any]] = {}
        for aid in agent_ids:
            with self._lock_for(aid):
                active = [r for r in self._leases.get(aid, {}).values() if r.expires_at > now_ts]
                if active:
                    oldest_age_s = max(0.0, now_ts - min(r.expires_at - ttl for r in active))
                    out[aid] = {
                        "count": len(active),
                        "reserved_usd": round(sum(r.cost for r in active), 6),
                        "oldest_age_s": round(oldest_age_s, 3),
                    }
        return out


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
    gate_timings: Optional[dict[str, Any]] = None,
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
                "would_have_blocked": False,
                "gate_timings": gate_timings,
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
    would_have_blocked: bool = False,
    block_reason: str = "",
    gate_timings: Optional[dict[str, Any]] = None,
    release_reservation_handle: Optional[Reservation] = None,
    completion_state: str = "completed",
) -> None:
    """Embed prompt, persist call atomically with reservation release, and trip circuit breaker."""
    released = False
    try:
        embedding = embedding_override if embedding_override is not None else get_embedding(prompt_text)

        def _persist() -> None:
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
                    "block_reason": block_reason,
                    "would_have_blocked": would_have_blocked,
                    "gate_timings": gate_timings,
                    "latency_ms": latency_ms,
                    "embedding": embedding,
                    "timestamp": timestamp,
                    "completion_state": completion_state,
                }
            )

        _reservations.settle(release_reservation_handle, persist_fn=_persist)
        released = True
        if breaker_enabled and completion_state == "completed":
            similar_count = count_recent_similar_calls(
                agent_id, embedding, minutes=5, reference_timestamp=timestamp
            )
            if similar_count >= 3:
                trip_circuit_policy(agent_id, run_id=run_id)
    except Exception as exc:
        if not released and release_reservation_handle is not None:
            _reservations.release(release_reservation_handle)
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
    vault_ms: float = 0.0,
) -> tuple[Optional[tuple[int, dict[str, Any], dict[str, Any]]], str, bool, float, bool, dict[str, Any]]:
    """Shared deterministic gate sequence for both streaming and non-streaming proxy calls."""

    gate_timings: dict[str, dict[str, Any]] = {
        "vault": {"ms": round(vault_ms, 2), "result": "PASS"},
        "kill_switch": {"ms": 0.0, "result": "PASS"},
        "purpose_guard": {"ms": 0.0, "result": "PASS"},
        "loop_cap": {"ms": 0.0, "result": "PASS"},
        "routing": {"ms": 0.0, "result": "PASS"},
    }
    enforcement_mode = "enforce"
    fail_mode = "open"
    would_have_blocked = False
    shadow_reason = ""
    fail_open_reason = ""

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
                est_avoided_cost, est_avoided_cost, 14, timestamp, reason, gate_timings,
            )
        else:
            _log_blocked_call(
                run_id, agent_id, task_id, prompt_text, body.model,
                est_avoided_cost, est_avoided_cost, 14, timestamp, reason, gate_timings,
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
                "enforcement_mode": enforcement_mode,
                "would_have_blocked": False,
                "log_line": f"BLOCKED ({status_code}) — {agent_id} ({body.model}) | {reason} | saved ${est_avoided_cost:.4f}",
                "workbench_enabled": guardrails_on,
            }
        )
        return status_code, _openai_error(error_msg, err_type=err_type, code=code), {"outcome": "blocked", "reason": reason}

    reservation_handle: Optional[Reservation] = None

    def _build_meta(breaker_flag: bool = False) -> dict[str, Any]:
        return {
            "enforcement_mode": enforcement_mode,
            "fail_mode": fail_mode,
            "would_have_blocked": would_have_blocked,
            "reason": shadow_reason or fail_open_reason,
            "gate_timings": gate_timings,
            "breaker_enabled": breaker_flag,
            "reservation_handle": reservation_handle,
        }

    ks_start = time.perf_counter_ns()
    batched_spend: Optional[float] = None
    batched_rpm: Optional[int] = None
    try:
        if (
            get_policy is _db_get_policy
            and get_agent_spend is _db_get_agent_spend
            and count_calls_last_minute is _db_count_calls_last_minute
        ):
            state = _run_with_timeout(
                lambda: get_pre_dispatch_state(agent_id, reference_timestamp=timestamp),
                INTERNAL_GATE_TIMEOUT_SECONDS,
            )
            policy = state["policy"]
            batched_spend = float(state["spend_usd"])
            batched_rpm = int(state["rpm_count"])
        else:
            policy = _run_with_timeout(lambda: get_policy(agent_id), INTERNAL_GATE_TIMEOUT_SECONDS)
    except Exception as exc:
        gate_timings["kill_switch"] = {
            "ms": round((time.perf_counter_ns() - ks_start) / 1_000_000, 2),
            "result": "FAIL OPEN",
        }
        fail_open_reason = f"FAIL_OPEN_BYPASS: policy lookup failed ({exc})"
        effective_model = body.model if caller_api_key else "gpt-4o"
        return None, effective_model, False, 0.0, False, _build_meta(False)

    enforcement_mode = str(policy.get("enforcement_mode") or "enforce")
    if enforcement_mode not in ("enforce", "shadow"):
        enforcement_mode = "enforce"
    fail_mode = str(policy.get("fail_mode") or "open")
    if fail_mode not in ("open", "closed"):
        fail_mode = "open"

    if not guardrails_on:
        gate_timings["kill_switch"]["ms"] = round((time.perf_counter_ns() - ks_start) / 1_000_000, 2)
        effective_model = body.model if caller_api_key else "gpt-4o"
        return None, effective_model, False, 0.0, False, _build_meta(False)

    if policy.get("is_paused"):
        gate_timings["kill_switch"] = {
            "ms": round((time.perf_counter_ns() - ks_start) / 1_000_000, 2),
            "result": "BLOCK 429",
        }
        return _emit_block("KILL SWITCH ACTIVE", "Agent service paused by operator", code="agent_paused"), body.model, False, 0.0, False, _build_meta(False)

    if policy.get("circuit_tripped") or policy.get("circuit_open"):
        if enforcement_mode == "shadow":
            would_have_blocked = True
            shadow_reason = "WOULD_BLOCK_429: 99.4% loop match (circuit tripped)"
            gate_timings["kill_switch"] = {
                "ms": round((time.perf_counter_ns() - ks_start) / 1_000_000, 2),
                "result": "WOULD BLOCK",
            }
        else:
            gate_timings["kill_switch"] = {
                "ms": round((time.perf_counter_ns() - ks_start) / 1_000_000, 2),
                "result": "BLOCK 429",
            }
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
                _build_meta(False),
            )
    else:
        gate_timings["kill_switch"]["ms"] = round((time.perf_counter_ns() - ks_start) / 1_000_000, 2)

    active_gate = "purpose_guard"
    gate_start = time.perf_counter_ns()
    breaker_enabled = bool(policy.get("breaker_enabled", True))
    try:
        allowed_purpose = str(policy.get("allowed_purpose") or "").strip()
        if allowed_purpose:
            from purpose_guard import evaluate_purpose

            decision = _run_with_timeout(
                lambda: evaluate_purpose(
                    prompt_text,
                    allowed_purpose,
                    embedding_fn=(
                        (lambda _t: embedding_override)
                        if embedding_override is not None
                        else get_embedding
                    ),
                    agent_id=agent_id,
                ),
                INTERNAL_GATE_TIMEOUT_SECONDS,
            )
            gate_timings["purpose_guard"]["ms"] = round((time.perf_counter_ns() - gate_start) / 1_000_000, 2)
            if not decision.allowed:
                if enforcement_mode == "shadow":
                    would_have_blocked = True
                    shadow_reason = shadow_reason or f"WOULD_BLOCK_403: {decision.reason}"
                    gate_timings["purpose_guard"]["result"] = "WOULD BLOCK"
                else:
                    gate_timings["purpose_guard"]["result"] = "BLOCK 403"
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
                        _build_meta(False),
                    )
        else:
            gate_timings["purpose_guard"]["ms"] = round((time.perf_counter_ns() - gate_start) / 1_000_000, 2)

        active_gate = "loop_cap"
        gate_start = time.perf_counter_ns()
        if breaker_enabled and _loop_cache.record_and_is_repeat_block(run_id, agent_id, prompt_text):
            if enforcement_mode == "shadow":
                would_have_blocked = True
                shadow_reason = shadow_reason or "WOULD_BLOCK_429: 100% loop match (fast-path cache)"
                gate_timings["loop_cap"] = {
                    "ms": round((time.perf_counter_ns() - gate_start) / 1_000_000, 2),
                    "result": "WOULD BLOCK",
                }
            else:
                gate_timings["loop_cap"] = {
                    "ms": round((time.perf_counter_ns() - gate_start) / 1_000_000, 2),
                    "result": "BLOCK 429",
                }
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
                    _build_meta(breaker_enabled),
                )

        active_gate = "routing"
        route_start = time.perf_counter_ns()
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
        gate_timings["routing"] = {
            "ms": round((time.perf_counter_ns() - route_start) / 1_000_000, 2),
            "result": "DOWNGRADED" if downgraded else "PASS",
        }

        active_gate = "loop_cap"
        reserved_cost = compute_simulated_cost(effective_model, est_tokens_in, body.max_tokens or 256)
        budget_limit = float(policy.get("budget_limit_usd", 1.0))
        rate_limit_rpm = int(policy.get("rate_limit_rpm", 30))

        def _read_spend_rpm() -> tuple[float, int]:
            if batched_spend is not None and batched_rpm is not None:
                return batched_spend, batched_rpm
            s = _run_with_timeout(lambda: get_agent_spend(agent_id), INTERNAL_GATE_TIMEOUT_SECONDS)
            r = _run_with_timeout(
                lambda: count_calls_last_minute(agent_id, reference_timestamp=timestamp),
                INTERNAL_GATE_TIMEOUT_SECONDS,
            )
            return s, r

        rejection, reservation_handle = _reservations.reserve(
            agent_id=agent_id,
            read_state_fn=_read_spend_rpm,
            budget_limit=budget_limit,
            rate_limit_rpm=rate_limit_rpm,
            reserved_cost=reserved_cost,
        )
        gate_timings["loop_cap"]["ms"] = round((time.perf_counter_ns() - gate_start) / 1_000_000, 2)
        if rejection is not None:
            reason = "BUDGET CAPPED" if "budget" in rejection.lower() else "RATE LIMITED (RPM)"
            code = "budget_exceeded" if "budget" in rejection.lower() else "rate_limit_exceeded"
            if enforcement_mode == "shadow":
                would_have_blocked = True
                shadow_reason = shadow_reason or f"WOULD_BLOCK_429: {reason}"
                gate_timings["loop_cap"]["result"] = "WOULD BLOCK"
                if reservation_handle is not None:
                    _reservations.release(reservation_handle)
                    reservation_handle = None
                reserved_cost = 0.0
            else:
                gate_timings["loop_cap"]["result"] = "BLOCK 429"
                return _emit_block(reason, rejection, code=code), body.model, False, 0.0, breaker_enabled, _build_meta(breaker_enabled)

        return None, effective_model, downgraded, reserved_cost, breaker_enabled, _build_meta(breaker_enabled)
    except Exception as exc:
        elapsed_ms = round((time.perf_counter_ns() - gate_start) / 1_000_000, 2)
        logger.warning("Internal gate %s failed/timed out for %s (fail_mode=%s): %s", active_gate, agent_id, fail_mode, exc)
        if fail_mode == "closed":
            gate_timings[active_gate] = {"ms": elapsed_ms, "result": "FAIL CLOSED 503"}
            return (
                _emit_block(
                    f"FAIL_CLOSED_503: {exc}",
                    f"BurnBrake proxy fail-closed: internal check timed out or failed ({exc})",
                    status_code=503,
                    err_type="server_error",
                    code="proxy_fail_closed",
                ),
                body.model,
                False,
                0.0,
                False,
                _build_meta(False),
            )
        gate_timings[active_gate] = {"ms": elapsed_ms, "result": "FAIL OPEN"}
        fail_open_reason = f"FAIL_OPEN_BYPASS: {exc}"
        return None, body.model, False, 0.0, False, _build_meta(False)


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
    vault_ms: float = 0.0,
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

    blocked, effective_model, downgraded, reserved_cost, breaker_enabled, gate_meta = _run_pre_dispatch_gates(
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
        vault_ms=vault_ms,
    )
    if blocked is not None:
        return blocked

    reservation_handle: Optional[Reservation] = (
        gate_meta.get("reservation_handle") if guardrails_on else None
    )
    handed_off = False

    litellm_messages = [m.model_dump(exclude_none=True) for m in body.messages]
    if not litellm_messages:
        litellm_messages = [{"role": "user", "content": "Hello"}]

    fallback_triggered = False
    downgraded_attempt_cost = 0.0
    start_ns = time.perf_counter_ns()
    try:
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
        except asyncio.CancelledError:
            _reservations.release(reservation_handle)
            reservation_handle = None
            raise
        except Exception as exc:
            _reservations.release(reservation_handle)
            reservation_handle = None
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
                would_have_blocked=gate_meta["would_have_blocked"],
                block_reason=gate_meta["reason"],
                gate_timings=gate_meta["gate_timings"],
                release_reservation_handle=reservation_handle,
            )
            handed_off = True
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
                would_have_blocked=gate_meta["would_have_blocked"],
                block_reason=gate_meta["reason"],
                gate_timings=gate_meta["gate_timings"],
                release_reservation_handle=reservation_handle,
            )
            handed_off = True
    finally:
        if not handed_off and reservation_handle is not None:
            _reservations.release(reservation_handle)

    event_type = "downgraded" if downgraded else "call"
    status_label = "downgraded" if downgraded else "allowed"
    reason_text = (
        gate_meta["reason"]
        if gate_meta["reason"]
        else (
            f"Auto-downgraded {body.model} -> {effective_model}"
            if downgraded
            else ("Guardrails OFF (raw bleed)" if not guardrails_on else "Passed gateway policy")
        )
    )
    log_prefix = (
        "SHADOW WOULD_BLOCK"
        if gate_meta["would_have_blocked"]
        else ("DOWNGRADED" if downgraded else ("RAW BLEED" if not guardrails_on else "ALLOWED"))
    )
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
            "enforcement_mode": gate_meta["enforcement_mode"],
            "would_have_blocked": gate_meta["would_have_blocked"],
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
                "enforcement_mode": gate_meta["enforcement_mode"],
                "fail_mode": gate_meta["fail_mode"],
                "would_have_blocked": gate_meta["would_have_blocked"],
                "gate_timings": gate_meta["gate_timings"],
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
    vault_ms: float = 0.0,
):
    """Handle stream=True OpenAI SSE passthrough while enforcing all pre-dispatch gates."""
    prompt_text = _extract_prompt_text(body.messages)
    est_tokens_in = max(10, len(prompt_text.split()))
    est_avoided_cost = max(0.0001, compute_simulated_cost("gpt-4o", est_tokens_in, 40))
    guardrails_on = get_workbench_mode()
    event_ts = datetime.now(timezone.utc).isoformat()

    blocked, effective_model, downgraded, reserved_cost, breaker_enabled, gate_meta = _run_pre_dispatch_gates(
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
        vault_ms=vault_ms,
    )
    if blocked is not None:
        status_code, payload, _ = blocked
        return JSONResponse(status_code=status_code, content=payload)

    kwargs = _build_litellm_kwargs(body, effective_model, caller_api_key, stream=True)
    served_model = kwargs["model"]

    reservation_handle: Optional[Reservation] = (
        gate_meta.get("reservation_handle") if guardrails_on else None
    )

    async def sse_gen():
        chunks_text: list[str] = []
        tokens_in = 0
        tokens_out = 0
        start_ns = time.perf_counter_ns()
        completion_state = "completed"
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
        except (GeneratorExit, asyncio.CancelledError):
            completion_state = "aborted"
            raise
        except Exception as exc:
            completion_state = "failed"
            logger.warning("Upstream stream error for %s (%s): %s", agent_id, served_model, exc)
            err_payload = _openai_error(f"Upstream stream error: {exc}", err_type="upstream_error", code="provider_error")
            yield f"data: {json.dumps(err_payload)}\n\n"
            yield "data: [DONE]\n\n"
        finally:
            if completion_state == "failed":
                _reservations.release(reservation_handle)
            elif completion_state == "aborted":
                _reservations.release(reservation_handle)
                latency_ms = int((time.perf_counter_ns() - start_ns) / 1_000_000)
                full_text = "".join(chunks_text)
                t_in = tokens_in or max(1, len(prompt_text.split()))
                t_out = tokens_out or (len(full_text.split()) if full_text.strip() else 0)
                cost_usd = compute_simulated_cost(effective_model, t_in, t_out)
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
                    unprotected_cost_usd=round(cost_usd, 8),
                    saved_usd=0.0,
                    latency_ms=latency_ms,
                    breaker_enabled=False,
                    timestamp=None,
                    would_have_blocked=gate_meta["would_have_blocked"],
                    block_reason=gate_meta["reason"],
                    gate_timings=gate_meta["gate_timings"],
                    release_reservation_handle=None,
                    completion_state="aborted",
                )
            else:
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
                    would_have_blocked=gate_meta["would_have_blocked"],
                    block_reason=gate_meta["reason"],
                    gate_timings=gate_meta["gate_timings"],
                    release_reservation_handle=reservation_handle,
                    completion_state="completed",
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
                        "reason": gate_meta["reason"] or f"Streamed via {served_model}",
                        "enforcement_mode": gate_meta["enforcement_mode"],
                        "would_have_blocked": gate_meta["would_have_blocked"],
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

    vault_start = time.perf_counter_ns()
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
    vault_ms = round((time.perf_counter_ns() - vault_start) / 1_000_000, 2)

    if body.stream:
        return await _stream_completion(
            body=body,
            agent_id=agent_id,
            task_id=task_id,
            run_id=run_id,
            caller_api_key=caller_api_key,
            background_tasks=background_tasks,
            vault_ms=vault_ms,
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
        vault_ms=vault_ms,
    )
    if status_code != 200:
        return JSONResponse(status_code=status_code, content=payload)
    return payload
