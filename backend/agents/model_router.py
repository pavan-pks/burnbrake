import json
import os
import re
from typing import Any

import litellm

litellm.drop_params = True

from agents.schemas import BurnBrakeState, ModelRouterFlag, ModelRouterOutput
from database import get_calls_for_agent

CHEAP_KEYWORDS = ("mini", "flash", "lite", "haiku", "8b", "instant")


def select_audit_model() -> str:
    """Prefer AUDIT_LLM_MODEL if set, else Groq when GROQ_API_KEY is configured."""
    override = os.getenv("AUDIT_LLM_MODEL", "").strip()
    if override:
        return override
    if os.getenv("GROQ_API_KEY", "").strip():
        return "groq/llama-3.1-8b-instant"
    return "gemini/gemini-3.5-flash-lite"


def _is_expensive_model(model_name: str) -> bool:
    lowered = (model_name or "").lower()
    return not any(kw in lowered for kw in CHEAP_KEYWORDS)


def _compute_cheap_cost(tokens_in: int, tokens_out: int) -> float:
    return (tokens_in * 0.15 / 1_000_000.0) + (tokens_out * 0.60 / 1_000_000.0)


def _heuristic_complexity_score(prompt_text: str) -> int:
    """Deterministic fallback complexity scorer (1-10) when Gemini is geo-blocked."""
    text = (prompt_text or "").strip()
    lowered = text.lower()
    heavy = ("architect", "security audit", "formal proof", "refactor entire", "distributed")
    if len(text) >= 1200 or any(sig in lowered for sig in heavy):
        return 7
    if len(text) >= 400:
        return 3
    return 2


def _extract_json_array(raw_text: str) -> list[dict[str, Any]]:
    text = (raw_text or "").strip()
    match = re.search(r"\[.*\]", text, re.DOTALL)
    if not match:
        return []
    parsed = json.loads(match.group(0))
    return parsed if isinstance(parsed, list) else []


def model_router_node(state: BurnBrakeState) -> dict[str, Any]:
    """
    LangGraph Node 2: Batch-score expensive-model calls for complexity (1-10)
    in ONE single gemini-3.5-flash-lite call and flag overprovisioned calls (complexity < 4).
    """
    try:
        calls = get_calls_for_agent(state.agent_id, state.lookback_hours)
        duplicate_ids: set[int] = set()
        if state.redundancy_output and state.redundancy_output.flags:
            for f in state.redundancy_output.flags:
                if f.call_id_1 != f.call_id_2:
                    duplicate_ids.add(int(f.call_id_2))

        expensive_calls = [
            c
            for c in calls
            if not c.get("is_blocked")
            and int(c["id"]) not in duplicate_ids
            and _is_expensive_model(c.get("model", ""))
        ]

        if not expensive_calls:
            return {
                "router_output": ModelRouterOutput(flags=[], total_overspend_usd=0.0),
                "node_error": None,
            }

        llm_batch = expensive_calls[:30]
        payload = [
            {
                "call_id": int(c["id"]),
                "prompt": str(c.get("prompt", ""))[:400],
            }
            for c in llm_batch
        ]

        scoring_prompt = (
            "You are an AI cost auditor. Rate the reasoning complexity of each prompt on a 1-10 integer scale "
            "(1 = trivial arithmetic/yes-no/one-word summary, 10 = deep multi-step architecture or research).\n"
            "Return ONLY a valid JSON array of objects with keys `call_id` (int) and `complexity` (int 1-10).\n\n"
            f"Prompts:\n{json.dumps(payload)}"
        )

        scores_by_id: dict[int, int] = {}
        try:
            response = litellm.completion(
                model=select_audit_model(),
                messages=[{"role": "user", "content": scoring_prompt}],
                num_retries=0,
                timeout=4,
            )
            raw_content = response.choices[0].message.content or "[]"
            scored_items = _extract_json_array(raw_content)

            for item in scored_items:
                if isinstance(item, dict) and "call_id" in item and "complexity" in item:
                    cid = int(item["call_id"])
                    score = max(1, min(10, int(item["complexity"])))
                    scores_by_id[cid] = score
        except Exception:
            for call in llm_batch:
                cid = int(call["id"])
                scores_by_id[cid] = _heuristic_complexity_score(str(call.get("prompt") or ""))

        for call in expensive_calls[30:]:
            cid = int(call["id"])
            if cid not in scores_by_id:
                scores_by_id[cid] = _heuristic_complexity_score(str(call.get("prompt") or ""))

        flags: list[ModelRouterFlag] = []
        total_overspend = 0.0

        for call in expensive_calls:
            cid = int(call["id"])
            complexity = scores_by_id.get(cid, 5)
            if complexity < 4:
                tokens_in = int(call.get("tokens_in") or 0)
                tokens_out = int(call.get("tokens_out") or 0)
                cost_actual = float(call.get("cost_usd") or 0.0)
                cost_mini = _compute_cheap_cost(tokens_in, tokens_out)
                overspend = max(0.0, cost_actual - cost_mini)
                total_overspend += overspend

                prompt_text = str(call.get("prompt") or "")
                preview = prompt_text[:90] + ("..." if len(prompt_text) > 90 else "")
                flags.append(
                    ModelRouterFlag(
                        call_id=cid,
                        prompt_preview=preview,
                        complexity_score=complexity,
                        model_used=str(call.get("model", "")),
                        cost_actual_usd=round(cost_actual, 6),
                        cost_mini_usd=round(cost_mini, 6),
                        overspend_usd=round(overspend, 6),
                        recommendation=(
                            "Enable Auto-Downgrade policy to route low-complexity prompts "
                            f"(score {complexity}/10) to gemini-3.5-flash-lite."
                        ),
                    )
                )

        total_agent_spend = sum(
            float(c.get("cost_usd") or 0.0) for c in calls if not c.get("is_blocked")
        )
        already_claimed_waste = (
            float(state.redundancy_output.total_waste_usd)
            if state.redundancy_output
            else 0.0
        )
        max_remaining = max(0.0, total_agent_spend - already_claimed_waste)
        clamped_overspend = min(total_overspend, max_remaining)
        if total_overspend > 0 and clamped_overspend < total_overspend and flags:
            ratio = clamped_overspend / total_overspend
            for flag in flags:
                flag.overspend_usd = round(flag.overspend_usd * ratio, 6)

        output = ModelRouterOutput(
            flags=flags,
            total_overspend_usd=round(clamped_overspend, 6),
        )
        return {"router_output": output, "node_error": None}
    except Exception as exc:
        return {
            "router_output": ModelRouterOutput(error=str(exc)),
            "node_error": f"model_router_error: {exc}",
        }
