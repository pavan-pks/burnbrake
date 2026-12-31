"""Idiomatic multi-agent LangGraph cost-governance workflow with ToolNode, MemorySaver, and interrupt()."""

from __future__ import annotations

import json
import uuid
from typing import Annotated, Any, Literal, Optional, TypedDict

from langchain_core.messages import AIMessage, AnyMessage, ToolMessage
from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, StateGraph
from langgraph.graph.message import add_messages
from langgraph.types import Command, interrupt
from pydantic import BaseModel, Field

import database as db_mod
from agents.tools import (
    detect_repeat_prompt_clusters,
    get_agent_spend_breakdown,
    get_blocked_events,
    governance_tool_node,
)


class PolicyPatchProposal(BaseModel):
    agent_id: str
    patch_type: Literal["budget_cap", "purpose_rule"]
    proposed_budget_cap_usd: Optional[float] = None
    proposed_purpose: Optional[str] = None
    estimated_savings_usd: float = 0.0
    estimated_false_blocks: int = 0
    off_scope_catch_rate: float = 1.0
    rationale: str = ""
    signature: str = ""


class GovernanceState(TypedDict, total=False):
    messages: Annotated[list[AnyMessage], add_messages]
    agent_id: str
    window_minutes: int
    severity: Literal["healthy", "loop_storm", "scope_drift"]
    nodes_visited: list[str]
    tool_calls_log: list[dict[str, Any]]
    forensics_summary: str
    proposal: Optional[dict[str, Any]]
    verifier_passed: bool
    verifier_critique: str
    retries: int
    rejected_signatures: list[str]
    approved: Optional[bool]
    resolution_status: str
    summary: str


def _append_node(state: GovernanceState, name: str) -> list[str]:
    visited = list(state.get("nodes_visited") or [])
    visited.append(name)
    return visited


def _extract_last_tool_payload(messages: list[AnyMessage], tool_name: str) -> Any:
    for msg in reversed(messages):
        if isinstance(msg, ToolMessage) and getattr(msg, "name", "") == tool_name:
            try:
                return json.loads(msg.content) if isinstance(msg.content, str) else msg.content
            except Exception:
                return msg.content
    return None


def triage_supervisor_node(state: GovernanceState) -> dict[str, Any]:
    """Classify incident severity into healthy, loop_storm, or scope_drift."""
    agent_id = str(state.get("agent_id") or "")
    window_minutes = int(state.get("window_minutes") or 60)

    try:
        spend_data = get_agent_spend_breakdown.invoke({"window_minutes": window_minutes})
        blocked_events = get_blocked_events.invoke({"reason_filter": "", "limit": 50})
        clusters = detect_repeat_prompt_clusters.invoke({"min_count": 2})
    except Exception as exc:
        return {
            "severity": "healthy",
            "nodes_visited": _append_node(state, "triage_supervisor"),
            "resolution_status": "tool_error",
            "summary": f"Triage tool error: {exc}",
        }

    agent_blocked = [
        e for e in blocked_events if not agent_id or str(e.get("agent_id")) == agent_id
    ]
    agent_clusters = [
        c for c in clusters if not agent_id or str(c.get("agent_id")) == agent_id
    ]
    scope_blocks = [
        e
        for e in agent_blocked
        if "scope" in str(e.get("block_reason") or "").lower()
    ]
    loop_or_cap_blocks = [
        e
        for e in agent_blocked
        if "loop" in str(e.get("block_reason") or "").lower()
        or "budget" in str(e.get("block_reason") or "").lower()
        or "circuit" in str(e.get("block_reason") or "").lower()
    ]

    if scope_blocks and len(scope_blocks) >= len(loop_or_cap_blocks):
        severity: Literal["healthy", "loop_storm", "scope_drift"] = "scope_drift"
        summary = f"Scope drift detected for '{agent_id}': {len(scope_blocks)} off-scope blocks."
    elif agent_clusters or loop_or_cap_blocks:
        severity = "loop_storm"
        summary = (
            f"Loop storm detected for '{agent_id}': "
            f"{len(agent_clusters)} repeat clusters, {len(loop_or_cap_blocks)} loop/cap blocks."
        )
    else:
        severity = "healthy"
        total_agents = len(spend_data.get("agents") or [])
        summary = f"Agent '{agent_id}' is healthy ({total_agents} agents checked, 0 active incidents)."

    return {
        "severity": severity,
        "nodes_visited": _append_node(state, "triage_supervisor"),
        "tool_calls_log": list(state.get("tool_calls_log") or [])
        + [
            {"node": "triage_supervisor", "tool": "get_agent_spend_breakdown"},
            {"node": "triage_supervisor", "tool": "get_blocked_events"},
            {"node": "triage_supervisor", "tool": "detect_repeat_prompt_clusters"},
        ],
        "resolution_status": "healthy_noop" if severity == "healthy" else "investigating",
        "summary": summary,
    }


def forensics_agent_node(state: GovernanceState) -> dict[str, Any]:
    """Emit tool calls for loop forensics or summarize ToolNode results."""
    messages = list(state.get("messages") or [])
    clusters = _extract_last_tool_payload(messages, "detect_repeat_prompt_clusters")
    blocked = _extract_last_tool_payload(messages, "get_blocked_events")

    if clusters is None or blocked is None:
        call_id_1 = f"call_{uuid.uuid4().hex[:8]}"
        call_id_2 = f"call_{uuid.uuid4().hex[:8]}"
        ai_msg = AIMessage(
            content="Running loop cluster and blocked-event forensics.",
            tool_calls=[
                {"name": "detect_repeat_prompt_clusters", "args": {"min_count": 2}, "id": call_id_1},
                {"name": "get_blocked_events", "args": {"reason_filter": "", "limit": 20}, "id": call_id_2},
            ],
        )
        return {
            "messages": [ai_msg],
            "nodes_visited": _append_node(state, "forensics_agent"),
            "tool_calls_log": list(state.get("tool_calls_log") or [])
            + [
                {"node": "forensics_agent", "tool": "detect_repeat_prompt_clusters"},
                {"node": "forensics_agent", "tool": "get_blocked_events"},
            ],
        }

    agent_id = str(state.get("agent_id") or "")
    matching = [c for c in (clusters or []) if not agent_id or str(c.get("agent_id")) == agent_id]
    aborted_count = sum(
        1
        for c in db_mod.get_all_calls(limit=2500)
        if (not agent_id or str(c.get("agent_id")) == agent_id)
        and str(c.get("completion_state") or "completed") == "aborted"
    )
    summary = (
        f"Forensics found {len(matching)} completed repeat clusters, "
        f"{len(blocked or [])} blocked events, and {aborted_count} aborted streams."
    )
    return {
        "forensics_summary": summary,
        "nodes_visited": _append_node(state, "forensics_agent"),
    }


def policy_simulator_agent_node(state: GovernanceState) -> dict[str, Any]:
    """Propose and simulate a budget cap patch, respecting verifier critique & rejections."""
    agent_id = str(state.get("agent_id") or "default-agent")
    messages = list(state.get("messages") or [])
    retries = int(state.get("retries") or 0)
    rejected = set(state.get("rejected_signatures") or [])
    critique = str(state.get("verifier_critique") or "")

    policy = db_mod.get_policy(agent_id)
    current_cap = float(policy.get("budget_limit_usd") or 1.0)
    calls = [c for c in db_mod.get_all_calls(limit=2500) if str(c.get("agent_id")) == agent_id and not c.get("is_blocked")]
    observed_spend = sum(float(c.get("cost_usd") or 0.0) for c in calls)

    # Generate candidate caps avoiding rejected signatures and no-op (== current_cap)
    base_candidates = (
        [50.0, round(observed_spend * 0.10, 2), round(observed_spend * 0.25, 2)]
        if observed_spend > 100.0
        else []
    ) + [
        round(max(0.005, observed_spend * 0.50 if observed_spend > 0 else current_cap * 0.50), 4),
        round(max(0.005, observed_spend * 0.75 if observed_spend > 0 else current_cap * 0.75), 4),
        round(max(0.005, observed_spend * 0.90 if observed_spend > 0 else current_cap * 0.85), 4),
        round(max(0.005, current_cap * 0.75), 4),
        round(max(0.005, current_cap * 0.50), 4),
    ]
    if "false" in critique.lower():
        # Loosen cap on retry when verifier flagged excessive false blocks
        base_candidates = [
            round(max(0.005, observed_spend * 0.90 if observed_spend > 0 else current_cap * 0.85), 4),
            round(max(0.005, observed_spend * 0.75 if observed_spend > 0 else current_cap * 0.75), 4),
            round(max(0.005, current_cap * 0.90), 4),
        ]

    candidates = [c for c in dict.fromkeys(base_candidates) if abs(c - current_cap) >= 1e-4]
    if not candidates:
        candidates = [round(max(0.005, current_cap * 0.50), 4)]

    chosen_cap = next((c for c in candidates if f"budget_cap:{agent_id}:{c}" not in rejected), candidates[-1])

    sim_result = _extract_last_tool_payload(messages, "simulate_budget_cap")
    last_msg = messages[-1] if messages else None
    need_tool_call = not (
        isinstance(last_msg, ToolMessage)
        and getattr(last_msg, "name", "") == "simulate_budget_cap"
        and isinstance(sim_result, dict)
        and round(float(sim_result.get("proposed_cap_usd") or 0.0), 4) == chosen_cap
    )

    if need_tool_call:
        ai_msg = AIMessage(
            content=f"Simulating budget cap ${chosen_cap:.4f} for {agent_id} (attempt {retries + 1}).",
            tool_calls=[
                {
                    "name": "simulate_budget_cap",
                    "args": {"agent_id": agent_id, "proposed_cap_usd": chosen_cap},
                    "id": f"call_{uuid.uuid4().hex[:8]}",
                }
            ],
        )
        return {
            "messages": [ai_msg],
            "nodes_visited": _append_node(state, "policy_simulator_agent"),
            "tool_calls_log": list(state.get("tool_calls_log") or [])
            + [{"node": "policy_simulator_agent", "tool": "simulate_budget_cap", "proposed_cap_usd": chosen_cap}],
        }

    saved = float((sim_result or {}).get("estimated_spend_saved_usd") or 0.0)
    false_blocks = int((sim_result or {}).get("false_blocks_created") or 0)
    sig = f"budget_cap:{agent_id}:{chosen_cap}"
    proposal = PolicyPatchProposal(
        agent_id=agent_id,
        patch_type="budget_cap",
        proposed_budget_cap_usd=chosen_cap,
        estimated_savings_usd=saved,
        estimated_false_blocks=false_blocks,
        rationale=f"Tighten {agent_id} budget cap to ${chosen_cap:.4f} (saves ${saved:.4f}, {false_blocks} false blocks).",
        signature=sig,
    ).model_dump()

    return {
        "proposal": proposal,
        "nodes_visited": _append_node(state, "policy_simulator_agent"),
    }


def purpose_tuner_agent_node(state: GovernanceState) -> dict[str, Any]:
    """Propose and simulate a tuned purpose rule for scope_drift incidents."""
    agent_id = str(state.get("agent_id") or "default-agent")
    messages = list(state.get("messages") or [])
    rejected = set(state.get("rejected_signatures") or [])
    policy = db_mod.get_policy(agent_id)
    existing = str(policy.get("allowed_purpose") or "customer support ticket triage").strip()

    base_terms = [w for w in existing.split() if w]
    candidate_sets = [
        base_terms + ["billing", "refund", "account"],
        base_terms + ["sql", "analytics", "reporting"],
    ]
    chosen_terms = next(
        (t for t in candidate_sets if f"purpose_rule:{agent_id}:{' '.join(t)}" not in rejected),
        candidate_sets[0],
    )
    sig = f"purpose_rule:{agent_id}:{' '.join(chosen_terms)}"

    sim_result = _extract_last_tool_payload(messages, "simulate_purpose_rule")
    last_msg = messages[-1] if messages else None
    need_tool_call = not (
        isinstance(last_msg, ToolMessage)
        and getattr(last_msg, "name", "") == "simulate_purpose_rule"
        and isinstance(sim_result, dict)
        and str(sim_result.get("candidate_purpose") or "") == " ".join(chosen_terms)
    )

    if need_tool_call:
        ai_msg = AIMessage(
            content=f"Simulating tuned purpose rule for {agent_id}.",
            tool_calls=[
                {
                    "name": "simulate_purpose_rule",
                    "args": {"agent_id": agent_id, "candidate_terms": chosen_terms},
                    "id": f"call_{uuid.uuid4().hex[:8]}",
                }
            ],
        )
        return {
            "messages": [ai_msg],
            "nodes_visited": _append_node(state, "purpose_tuner_agent"),
            "tool_calls_log": list(state.get("tool_calls_log") or [])
            + [{"node": "purpose_tuner_agent", "tool": "simulate_purpose_rule", "terms": chosen_terms}],
        }

    false_blocks = int((sim_result or {}).get("false_blocks_created") or 0)
    catch_rate = float((sim_result or {}).get("off_scope_catch_rate") or 1.0)
    candidate_purpose = " ".join(chosen_terms)
    proposal = PolicyPatchProposal(
        agent_id=agent_id,
        patch_type="purpose_rule",
        proposed_purpose=candidate_purpose,
        estimated_savings_usd=round(0.01 * max(1, len(chosen_terms)), 4),
        estimated_false_blocks=false_blocks,
        off_scope_catch_rate=catch_rate,
        rationale=f"Refine allowed_purpose for {agent_id} (off-scope catch {catch_rate*100:.0f}%, {false_blocks} false blocks).",
        signature=sig,
    ).model_dump()

    return {
        "proposal": proposal,
        "nodes_visited": _append_node(state, "purpose_tuner_agent"),
    }


def verifier_node(state: GovernanceState) -> dict[str, Any]:
    """Verify the proposed patch reduces risk/spend without excessive false blocks."""
    proposal = state.get("proposal") or {}
    retries = int(state.get("retries") or 0)
    rejected = set(state.get("rejected_signatures") or [])

    sig = str(proposal.get("signature") or "")
    savings = float(proposal.get("estimated_savings_usd") or 0.0)
    false_blocks = int(proposal.get("estimated_false_blocks") or 0)
    catch_rate = float(proposal.get("off_scope_catch_rate") or 1.0)
    patch_type = str(proposal.get("patch_type") or "budget_cap")

    critique = ""
    passed = True
    agent_id = str(proposal.get("agent_id") or state.get("agent_id") or "")
    current_cap = float((db_mod.get_policy(agent_id) or {}).get("budget_limit_usd") or 0.0)
    proposed_cap = proposal.get("proposed_budget_cap_usd")
    if sig in rejected:
        passed = False
        critique = "Proposal was previously rejected by human operator; generate an alternative."
    elif patch_type == "budget_cap" and proposed_cap is not None and abs(float(proposed_cap) - current_cap) < 1e-4:
        passed = False
        critique = "Proposed cap equals current cap (no-op); choose a different cap."
    elif false_blocks > 1:
        passed = False
        critique = f"Too many false blocks ({false_blocks}); loosen threshold."
    elif patch_type == "budget_cap" and savings <= 0.0:
        passed = False
        critique = "Proposed cap saves $0.00; tighten cap to capture waste."
    elif patch_type == "purpose_rule" and catch_rate < 0.5:
        passed = False
        critique = f"Off-scope catch rate too low ({catch_rate:.2f})."

    next_retries = retries if passed else retries + 1
    return {
        "verifier_passed": passed,
        "verifier_critique": critique,
        "retries": next_retries,
        "nodes_visited": _append_node(state, "verifier_node"),
    }


def human_approval_node(state: GovernanceState) -> dict[str, Any]:
    """Pause with LangGraph interrupt() for human approval and persist decision."""
    proposal = dict(state.get("proposal") or {})
    decision = interrupt(proposal)
    approved = bool(isinstance(decision, dict) and decision.get("approved"))
    rejected = list(state.get("rejected_signatures") or [])

    if approved:
        agent_id = str(proposal.get("agent_id") or state.get("agent_id") or "")
        current = db_mod.get_policy(agent_id)
        db_mod.upsert_policy(
            agent_id=agent_id,
            is_paused=bool(current.get("is_paused", False)),
            budget_limit_usd=float(
                proposal.get("proposed_budget_cap_usd")
                if proposal.get("proposed_budget_cap_usd") is not None
                else current.get("budget_limit_usd", 1.0)
            ),
            rate_limit_rpm=int(current.get("rate_limit_rpm", 30)),
            breaker_enabled=bool(current.get("breaker_enabled", True)),
            circuit_tripped=bool(current.get("circuit_tripped", False)),
            auto_downgrade=bool(current.get("auto_downgrade", False)),
            allowed_purpose=str(
                proposal.get("proposed_purpose")
                if proposal.get("proposed_purpose") is not None
                else current.get("allowed_purpose", "")
            ),
        )
        return {
            "approved": True,
            "resolution_status": "approved",
            "nodes_visited": _append_node(state, "human_approval"),
            "summary": f"Approved and applied patch for {agent_id}.",
        }

    sig = str(proposal.get("signature") or "")
    if sig and sig not in rejected:
        rejected.append(sig)
    return {
        "approved": False,
        "rejected_signatures": rejected,
        "resolution_status": "rejected",
        "nodes_visited": _append_node(state, "human_approval"),
        "summary": f"Rejected patch '{sig}'; recorded in thread state.",
    }


def _route_after_triage(state: GovernanceState) -> str:
    sev = state.get("severity")
    if sev == "healthy":
        return "healthy"
    if sev == "scope_drift":
        return "scope_drift"
    return "loop_storm"


def _route_after_forensics(state: GovernanceState) -> str:
    msgs = state.get("messages") or []
    if msgs and isinstance(msgs[-1], AIMessage) and getattr(msgs[-1], "tool_calls", None):
        return "tools"
    return "simulate"


def _route_after_simulator(state: GovernanceState) -> str:
    msgs = state.get("messages") or []
    if msgs and isinstance(msgs[-1], AIMessage) and getattr(msgs[-1], "tool_calls", None):
        return "tools"
    return "verify"


def _route_after_purpose_tuner(state: GovernanceState) -> str:
    msgs = state.get("messages") or []
    if msgs and isinstance(msgs[-1], AIMessage) and getattr(msgs[-1], "tool_calls", None):
        return "tools"
    return "verify"


def _route_after_verifier(state: GovernanceState) -> str:
    if state.get("verifier_passed"):
        return "approve"
    if int(state.get("retries") or 0) < 2:
        if state.get("severity") == "scope_drift":
            return "retry_purpose"
        return "retry_simulator"
    return "approve"


def build_governance_graph():
    """Build and compile the multi-agent cost-governance StateGraph with MemorySaver."""
    wf = StateGraph(GovernanceState)

    wf.add_node("triage_supervisor", triage_supervisor_node)
    wf.add_node("forensics_agent", forensics_agent_node)
    wf.add_node("forensics_tools", governance_tool_node)
    wf.add_node("policy_simulator_agent", policy_simulator_agent_node)
    wf.add_node("simulator_tools", governance_tool_node)
    wf.add_node("purpose_tuner_agent", purpose_tuner_agent_node)
    wf.add_node("purpose_tools", governance_tool_node)
    wf.add_node("verifier_node", verifier_node)
    wf.add_node("human_approval", human_approval_node)

    wf.set_entry_point("triage_supervisor")

    wf.add_conditional_edges(
        "triage_supervisor",
        _route_after_triage,
        {
            "healthy": END,
            "loop_storm": "forensics_agent",
            "scope_drift": "purpose_tuner_agent",
        },
    )
    wf.add_conditional_edges(
        "forensics_agent",
        _route_after_forensics,
        {"tools": "forensics_tools", "simulate": "policy_simulator_agent"},
    )
    wf.add_edge("forensics_tools", "forensics_agent")

    wf.add_conditional_edges(
        "policy_simulator_agent",
        _route_after_simulator,
        {"tools": "simulator_tools", "verify": "verifier_node"},
    )
    wf.add_edge("simulator_tools", "policy_simulator_agent")

    wf.add_conditional_edges(
        "purpose_tuner_agent",
        _route_after_purpose_tuner,
        {"tools": "purpose_tools", "verify": "verifier_node"},
    )
    wf.add_edge("purpose_tools", "purpose_tuner_agent")

    wf.add_conditional_edges(
        "verifier_node",
        _route_after_verifier,
        {
            "retry_simulator": "policy_simulator_agent",
            "retry_purpose": "purpose_tuner_agent",
            "approve": "human_approval",
        },
    )
    wf.add_edge("human_approval", END)

    return wf.compile(checkpointer=MemorySaver())


governance_graph = build_governance_graph()


def _format_graph_response(thread_id: str, result: dict[str, Any]) -> dict[str, Any]:
    interrupts = result.get("__interrupt__") or []
    interrupted = bool(interrupts)
    return {
        "thread_id": thread_id,
        "agent_id": result.get("agent_id", ""),
        "severity": result.get("severity", "healthy"),
        "nodes_visited": result.get("nodes_visited", []),
        "tool_calls": result.get("tool_calls_log", []),
        "verifier_retries": int(result.get("retries") or 0),
        "proposal": result.get("proposal"),
        "rejected_signatures": result.get("rejected_signatures", []),
        "interrupted": interrupted,
        "approved": result.get("approved"),
        "resolution_status": result.get("resolution_status", "interrupted" if interrupted else "completed"),
        "summary": result.get("summary", ""),
    }


def investigate_incident(
    agent_id: str,
    window_minutes: int = 60,
    thread_id: Optional[str] = None,
) -> dict[str, Any]:
    """Run the governance graph for agent_id up to END or human-approval interrupt()."""
    tid = thread_id or f"gov-{agent_id}-{uuid.uuid4().hex[:8]}"
    config = {"configurable": {"thread_id": tid}}
    initial_state: GovernanceState = {
        "messages": [],
        "agent_id": agent_id,
        "window_minutes": window_minutes,
        "nodes_visited": [],
        "tool_calls_log": [],
        "retries": 0,
    }
    result = governance_graph.invoke(initial_state, config=config)
    return _format_graph_response(tid, result)


def approve_incident(
    thread_id: str,
    approved: bool,
    feedback: str = "",
) -> dict[str, Any]:
    """Resume an interrupted governance thread using LangGraph Command(resume=...)."""
    config = {"configurable": {"thread_id": thread_id}}
    snapshot = governance_graph.get_state(config)
    values = dict(snapshot.values or {}) if snapshot else {}
    if not snapshot or not values:
        return {
            "thread_id": thread_id,
            "agent_id": "",
            "severity": "healthy",
            "nodes_visited": [],
            "tool_calls": [],
            "verifier_retries": 0,
            "proposal": None,
            "rejected_signatures": [],
            "interrupted": False,
            "approved": None,
            "resolution_status": "not_found",
            "summary": f"Governance thread '{thread_id}' not found.",
        }
    if not snapshot.next:
        resp = _format_graph_response(thread_id, values)
        resp["resolution_status"] = "already_resolved"
        return resp

    result = governance_graph.invoke(
        Command(resume={"approved": approved, "feedback": feedback}),
        config=config,
    )
    return _format_graph_response(thread_id, result)
