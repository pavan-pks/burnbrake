"""LangGraph @tool definitions and ToolNode for BurnBrake cost-governance agents."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from langchain_core.tools import tool
from langgraph.prebuilt import ToolNode

import database as db_mod
from purpose_guard import evaluate_purpose


def _recent_calls(window_minutes: int = 60, limit: int = 2500) -> list[dict[str, Any]]:
    calls = db_mod.get_all_calls(limit=limit)
    if window_minutes <= 0:
        return calls
    cutoff = datetime.now(timezone.utc) - timedelta(minutes=window_minutes)
    filtered: list[dict[str, Any]] = []
    for c in calls:
        ts = str(c.get("timestamp") or "").strip()
        if not ts:
            filtered.append(c)
            continue
        try:
            dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            if dt >= cutoff:
                filtered.append(c)
        except Exception:
            filtered.append(c)
    return filtered


@tool
def get_agent_spend_breakdown(window_minutes: int = 60) -> dict[str, Any]:
    """Return per-agent spend, call volume, and blocked counts within window_minutes."""
    calls = _recent_calls(window_minutes=window_minutes)
    agents = {str(a["agent_id"]): a for a in db_mod.get_all_agents()}
    breakdown: dict[str, dict[str, Any]] = {}
    for c in calls:
        aid = str(c.get("agent_id") or "unknown")
        entry = breakdown.setdefault(
            aid,
            {
                "agent_id": aid,
                "calls": 0,
                "successful_calls": 0,
                "aborted_calls": 0,
                "failed_calls": 0,
                "blocked_calls": 0,
                "spend_usd": 0.0,
                "budget_limit_usd": float(agents.get(aid, {}).get("budget_limit_usd", 1.0)),
            },
        )
        entry["calls"] += 1
        c_state = str(c.get("completion_state") or "completed")
        if c.get("is_blocked") or c.get("would_have_blocked"):
            entry["blocked_calls"] += 1
        elif c_state == "aborted":
            entry["aborted_calls"] += 1
        elif c_state == "failed":
            entry["failed_calls"] += 1
        else:
            entry["successful_calls"] += 1
        entry["spend_usd"] = round(entry["spend_usd"] + float(c.get("cost_usd") or 0.0), 6)

    for aid, policy in agents.items():
        if aid not in breakdown:
            breakdown[aid] = {
                "agent_id": aid,
                "calls": 0,
                "blocked_calls": 0,
                "spend_usd": 0.0,
                "budget_limit_usd": float(policy.get("budget_limit_usd", 1.0)),
            }

    return {"window_minutes": window_minutes, "agents": list(breakdown.values())}


@tool
def get_blocked_events(reason_filter: str = "", limit: int = 20) -> list[dict[str, Any]]:
    """Return recent blocked or shadow-would-block events, optionally filtered by reason."""
    calls = db_mod.get_all_calls(limit=2500)
    needle = (reason_filter or "").strip().lower()
    out: list[dict[str, Any]] = []
    for c in calls:
        if not (c.get("is_blocked") or c.get("would_have_blocked")):
            continue
        reason = str(c.get("block_reason") or "")
        if needle and needle not in reason.lower():
            continue
        out.append(
            {
                "id": c.get("id"),
                "agent_id": c.get("agent_id"),
                "block_reason": reason,
                "prompt_preview": str(c.get("prompt") or "")[:120],
                "saved_usd": float(c.get("saved_usd") or 0.0),
                "completion_state": str(c.get("completion_state") or "completed"),
                "timestamp": c.get("timestamp"),
            }
        )
        if len(out) >= max(1, limit):
            break
    return out


@tool
def detect_repeat_prompt_clusters(min_count: int = 2) -> list[dict[str, Any]]:
    """Group recent calls by normalized prompt per agent and return clusters with >= min_count hits."""
    calls = db_mod.get_all_calls(limit=2500)
    groups: dict[tuple[str, str], dict[str, Any]] = {}
    for c in calls:
        if c.get("is_blocked") or (c.get("completion_state") or "completed") != "completed":
            continue
        aid = str(c.get("agent_id") or "unknown")
        norm = " ".join(str(c.get("prompt") or "").split()).lower()[:160]
        if not norm:
            continue
        g = groups.setdefault(
            (aid, norm),
            {"agent_id": aid, "prompt_preview": norm, "count": 0, "total_cost_usd": 0.0, "completion_state": "completed"},
        )
        g["count"] += 1
        g["total_cost_usd"] = round(g["total_cost_usd"] + float(c.get("cost_usd") or 0.0), 6)

    clusters = [g for g in groups.values() if g["count"] >= max(2, min_count)]
    clusters.sort(key=lambda x: (-x["count"], -x["total_cost_usd"]))
    return clusters


@tool
def simulate_budget_cap(agent_id: str, proposed_cap_usd: float) -> dict[str, Any]:
    """Simulate a proposed budget cap against recent calls for agent_id."""
    calls = [c for c in db_mod.get_all_calls(limit=200) if str(c.get("agent_id")) == agent_id]
    calls_chron = list(reversed(calls))
    running = 0.0
    saved = 0.0
    false_blocks = 0
    for c in calls_chron:
        if c.get("is_blocked"):
            continue
        cost = float(c.get("cost_usd") or 0.0)
        if running + cost > proposed_cap_usd:
            saved += cost
            # Non-duplicate calls blocked by a tighter cap count as potential false blocks
            if not str(c.get("block_reason") or ""):
                false_blocks += 1
        else:
            running += cost

    return {
        "agent_id": agent_id,
        "proposed_cap_usd": round(float(proposed_cap_usd), 6),
        "current_spend_usd": round(sum(float(c.get("cost_usd") or 0.0) for c in calls_chron if not c.get("is_blocked")), 6),
        "estimated_spend_saved_usd": round(saved, 6),
        "false_blocks_created": false_blocks,
    }


@tool
def simulate_purpose_rule(agent_id: str, candidate_terms: list[str]) -> dict[str, Any]:
    """Test candidate purpose terms against recent allowed and off-scope logs for agent_id."""
    candidate_purpose = " ".join(t.strip() for t in candidate_terms if t and t.strip())
    calls = [c for c in db_mod.get_all_calls(limit=200) if str(c.get("agent_id")) == agent_id]
    on_scope = [c for c in calls if not c.get("is_blocked")]
    off_scope = [c for c in calls if c.get("is_blocked") and "scope" in str(c.get("block_reason") or "").lower()]

    false_blocks = 0
    for c in on_scope:
        if not evaluate_purpose(str(c.get("prompt") or ""), candidate_purpose).allowed:
            false_blocks += 1

    caught = 0
    for c in off_scope:
        if not evaluate_purpose(str(c.get("prompt") or ""), candidate_purpose).allowed:
            caught += 1

    on_pass_rate = ((len(on_scope) - false_blocks) / len(on_scope)) if on_scope else 1.0
    off_catch_rate = (caught / len(off_scope)) if off_scope else 1.0
    return {
        "agent_id": agent_id,
        "candidate_purpose": candidate_purpose,
        "on_scope_tested": len(on_scope),
        "off_scope_tested": len(off_scope),
        "false_blocks_created": false_blocks,
        "on_scope_pass_rate": round(on_pass_rate, 4),
        "off_scope_catch_rate": round(off_catch_rate, 4),
    }


GOVERNANCE_TOOLS = [
    get_agent_spend_breakdown,
    get_blocked_events,
    detect_repeat_prompt_clusters,
    simulate_budget_cap,
    simulate_purpose_rule,
]

governance_tool_node = ToolNode(GOVERNANCE_TOOLS)
