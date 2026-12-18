"""Purpose-bound intent gate to block ulterior / off-scope AI API usage."""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import Callable, Optional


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
) -> PurposeDecision:
    """
    Compare an incoming prompt against the agent's declared `allowed_purpose`.
    Returns `allowed=False` (`OFF_SCOPE`) when the prompt falls outside scope.
    """
    purpose = (allowed_purpose or "").strip()
    if not purpose:
        return PurposeDecision(allowed=True, similarity=1.0, reason="No purpose restriction")

    p_tokens = _content_tokens(prompt_text)
    a_tokens = _content_tokens(purpose)
    overlap = len(p_tokens & a_tokens)

    if embedding_fn is not None:
        try:
            v_prompt = embedding_fn(prompt_text)
            v_purpose = embedding_fn(purpose)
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
        allowed=False,
        similarity=0.0,
        reason=f"OFF_SCOPE: prompt outside allowed purpose '{purpose[:60]}'",
    )
