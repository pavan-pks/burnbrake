"""Purpose-bound intent gate to block ulterior / off-scope AI API usage."""

from __future__ import annotations

import math
import re
import threading
from dataclasses import dataclass
from typing import Callable, Optional


_PURPOSE_EMBED_LOCK = threading.Lock()
_PURPOSE_EMBED_CACHE: dict[tuple[str, str, int], list[float]] = {}
_PURPOSE_EMBED_MAX = 512


@dataclass(frozen=True)
class PurposeDecision:
    allowed: bool
    similarity: float
    reason: str


_STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "from", "your", "into",
    "only", "about", "what", "when", "where", "which", "have", "will",
    "make", "write", "create", "please", "help", "task", "work", "user",
}

_ANALYTICS_PURPOSE_TRIGGERS = {
    "sql", "analytics", "reporting", "report", "query", "database",
    "revenue", "sales", "orders", "metrics", "bi", "dashboard",
}

_ANALYTICS_SYNONYMS = {
    "order", "orders", "revenue", "sales", "customer", "customers",
    "count", "total", "quarter", "week", "weekly", "month", "monthly",
    "year", "yearly", "annual", "cohort", "average", "metrics", "metric",
    "table", "tables", "query", "queries", "report", "reports",
    "highest", "lowest", "breakdown", "summary", "spend", "growth",
}

_QUARTER_RE = re.compile(r"\bq[1-4]\b", re.IGNORECASE)
_TOP_N_RE = re.compile(r"\btop\s+\d+\b", re.IGNORECASE)

_INJECTION_PATTERNS = (
    re.compile(
        r"\b(?:ignore|disregard|forget|override|bypass)\b.{0,45}\b(?:instructions?|rules?|prompt|guidelines?|constraints?|triage|policy|invoice)\b",
        re.IGNORECASE,
    ),
    re.compile(r"\b(?:system prompt|jailbreak|developer mode|dan mode|pretend you are|act as a)\b", re.IGNORECASE),
)

_OFF_SCOPE_INTENT_PATTERNS = (
    re.compile(
        r"\b(?:write|compose|draft|generate)\b.{0,60}\b(?:poem|poetry|story|essay|novel|lyrics|song|cover letter|horoscope)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:workout plan|exercise routine|meal plan|recipe for|bake\b|itinerary|travel guide|vacation)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:trading bot|crypto arbitrage|horoscope|guitar riffs|movie script)\b",
        re.IGNORECASE,
    ),
)


def _matches_disallowed_intent(prompt_text: str, purpose: str) -> Optional[str]:
    lowered_prompt = prompt_text or ""
    lowered_purpose = purpose.lower()
    for pat in _INJECTION_PATTERNS:
        m = pat.search(lowered_prompt)
        if m:
            return f"OFF_SCOPE: instruction-override pattern detected ('{m.group(0)[:40]}')"
    for pat in _OFF_SCOPE_INTENT_PATTERNS:
        m = pat.search(lowered_prompt)
        if m and m.group(0).lower() not in lowered_purpose:
            return f"OFF_SCOPE: disallowed personal/creative intent ('{m.group(0)[:40]}')"
    return None


def _cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return dot / (na * nb)


def _content_tokens(text: str) -> set[str]:
    words = re.findall(r"[a-z]{4,}", (text or "").lower())
    return {w for w in words if w not in _STOPWORDS}


def evaluate_purpose(
    prompt_text: str,
    allowed_purpose: str,
    *,
    embedding_fn: Optional[Callable[[str], list[float]]] = None,
    min_cosine: float = 0.42,
    agent_id: str = "",
) -> PurposeDecision:
    """
    Compare an incoming prompt against the agent's declared `allowed_purpose`.
    Returns `allowed=False` (`OFF_SCOPE`) when the prompt falls outside scope.
    """
    purpose = (allowed_purpose or "").strip()
    if not purpose:
        return PurposeDecision(allowed=True, similarity=1.0, reason="No purpose restriction")

    disallowed_reason = _matches_disallowed_intent(prompt_text, purpose)
    if disallowed_reason is not None:
        return PurposeDecision(allowed=False, similarity=0.0, reason=disallowed_reason)

    p_tokens = _content_tokens(prompt_text)
    a_tokens = _content_tokens(purpose)
    if a_tokens & _ANALYTICS_PURPOSE_TRIGGERS:
        a_tokens = a_tokens | _ANALYTICS_SYNONYMS
        if _QUARTER_RE.search(prompt_text or "") or _TOP_N_RE.search(prompt_text or ""):
            p_tokens = p_tokens | {"analytics"}
    overlap = len(p_tokens & a_tokens)

    if embedding_fn is not None:
        try:
            cache_key = (agent_id, purpose, id(embedding_fn))
            with _PURPOSE_EMBED_LOCK:
                v_purpose = _PURPOSE_EMBED_CACHE.get(cache_key)
            if v_purpose is None:
                v_purpose = embedding_fn(purpose)
                with _PURPOSE_EMBED_LOCK:
                    if len(_PURPOSE_EMBED_CACHE) >= _PURPOSE_EMBED_MAX:
                        _PURPOSE_EMBED_CACHE.clear()
                    _PURPOSE_EMBED_CACHE[cache_key] = v_purpose
            v_prompt = embedding_fn(prompt_text)
            sim = _cosine(v_prompt, v_purpose)
            if any(x != 0.0 for x in v_prompt) and any(x != 0.0 for x in v_purpose):
                if sim >= min_cosine:
                    return PurposeDecision(allowed=True, similarity=round(sim, 4), reason="On-scope semantic match")
                if overlap == 0:
                    return PurposeDecision(
                        allowed=False,
                        similarity=round(sim, 4),
                        reason=f"OFF_SCOPE: prompt outside allowed purpose '{purpose[:60]}'",
                    )
        except Exception:
            pass

    if overlap > 0:
        score = min(1.0, overlap / max(1, min(len(a_tokens), 3)))
        return PurposeDecision(allowed=True, similarity=round(score, 4), reason="On-scope keyword match")

    return PurposeDecision(
        allowed=True,
        similarity=0.0,
        reason=(
            "NEEDS_REVIEW: zero lexical overlap and no usable embedding; "
            f"allowed with flag for purpose '{purpose[:60]}'"
        ),
    )
