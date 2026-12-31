"""Realistic enterprise overnight incident seed for Northstar Desk (northstar-support)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Callable

from proxy import compute_simulated_cost
from victim_agent import _deterministic_embedding

NORTHSTAR_AGENT_ID = "northstar-support"
NORTHSTAR_ALLOWED_PURPOSE = (
    "Answer customer support tickets, billing inquiries, refunds, and order status updates"
)

LOOP_STORM_CLUSTERS: list[tuple[str, int]] = [
    ("Fetch status for customer order #90412 in support queue and verify carrier tracking.", 401),
    ("Retry webhook delivery for refund ticket #44190: payment gateway timeout 504.", 401),
    ("Check subscription renewal invoice #77821 for enterprise workspace acme-corp.", 401),
    ("Re-sync Zendesk ticket #31094 attachments and billing ledger summary.", 401),
]

TRIAGE_TEMPLATES: list[str] = [
    "Classify ticket #{tid} urgency (low/med/high): Password reset email delayed.",
    "Classify ticket #{tid} urgency (low/med/high): Invoice PDF export shows $0.00.",
    "Classify ticket #{tid} urgency (low/med/high): API key rotation reminder for workspace.",
    "Classify ticket #{tid} urgency (low/med/high): Update billing contact email on account.",
]


def build_northstar_seed_rows(now: datetime | None = None) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """
    Build the loose starting policy and ~1,964 historical calls for Northstar Desk.

    Uses real frontier model pricing from proxy.compute_simulated_cost:
    - 1,604 claude-3-5-sonnet calls (4 originals + 1,600 duplicate retries): ~$680 duplicate waste
    - 360 gpt-4o low-complexity triage calls (downgradeable to gpt-4o-mini): ~$160 overspend
    Total recoverable waste: ~$840.00.
    """
    base_time = (now or datetime.now(timezone.utc)) - timedelta(hours=6)

    policy: dict[str, Any] = {
        "agent_id": NORTHSTAR_AGENT_ID,
        "is_paused": False,
        "budget_limit_usd": 1000.00,
        "rate_limit_rpm": 600,
        "breaker_enabled": False,
        "circuit_tripped": False,
        "auto_downgrade": False,
        "allowed_purpose": NORTHSTAR_ALLOWED_PURPOSE,
        "enforcement_mode": "enforce",
        "fail_mode": "open",
    }

    rows: list[dict[str, Any]] = []
    offset_sec = 0

    # 1. Overnight duplicate loop storm (4 clusters x 401 calls = 1,604 calls; 1,600 duplicates)
    loop_tokens_in = 100_000
    loop_tokens_out = 8_333
    loop_cost = compute_simulated_cost("claude-3-5-sonnet", loop_tokens_in, loop_tokens_out)

    for cluster_idx, (prompt, count) in enumerate(LOOP_STORM_CLUSTERS):
        emb = _deterministic_embedding(prompt)
        for rep in range(count):
            ts = (base_time + timedelta(seconds=offset_sec)).isoformat()
            offset_sec += 8
            rows.append(
                {
                    "run_id": "northstar-overnight",
                    "agent_id": NORTHSTAR_AGENT_ID,
                    "task_id": f"loop-c{cluster_idx + 1}-{rep + 1}",
                    "prompt": prompt,
                    "response": "Order/ticket sync retry acknowledged.",
                    "model": "claude-3-5-sonnet",
                    "requested_model": "claude-3-5-sonnet",
                    "served_model": "claude-3-5-sonnet",
                    "pricing_simulated": True,
                    "tokens_in": loop_tokens_in,
                    "tokens_out": loop_tokens_out,
                    "cost_usd": loop_cost,
                    "unprotected_cost_usd": loop_cost,
                    "saved_usd": 0.0,
                    "is_blocked": False,
                    "block_reason": "",
                    "would_have_blocked": False,
                    "latency_ms": 420,
                    "embedding": emb,
                    "timestamp": ts,
                }
            )

    # 2. Overprovisioned low-complexity frontier calls (360 gpt-4o calls -> ~$160 recoverable vs gpt-4o-mini)
    triage_tokens_in = 120_000
    triage_tokens_out = 17_282
    triage_cost = compute_simulated_cost("gpt-4o", triage_tokens_in, triage_tokens_out)

    for i in range(360):
        prompt = TRIAGE_TEMPLATES[i % len(TRIAGE_TEMPLATES)].format(tid=1001 + i)
        emb = _deterministic_embedding(prompt)
        ts = (base_time + timedelta(seconds=offset_sec)).isoformat()
        offset_sec += 10
        rows.append(
            {
                "run_id": "northstar-overnight",
                "agent_id": NORTHSTAR_AGENT_ID,
                "task_id": f"triage-{1001 + i}",
                "prompt": prompt,
                "response": "Urgency: medium.",
                "model": "gpt-4o",
                "requested_model": "gpt-4o",
                "served_model": "gpt-4o",
                "pricing_simulated": True,
                "tokens_in": triage_tokens_in,
                "tokens_out": triage_tokens_out,
                "cost_usd": triage_cost,
                "unprotected_cost_usd": triage_cost,
                "saved_usd": 0.0,
                "is_blocked": False,
                "block_reason": "",
                "would_have_blocked": False,
                "latency_ms": 380,
                "embedding": emb,
                "timestamp": ts,
            }
        )

    return policy, rows


def seed_northstar_in_memory(
    upsert_policy_fn: Callable[..., Any],
    insert_call_fn: Callable[[dict[str, Any]], Any],
) -> dict[str, Any]:
    """Seed Northstar Desk into an InMemoryFakeDB or custom persistence callbacks."""
    policy, rows = build_northstar_seed_rows()
    upsert_policy_fn(**policy)
    for row in rows:
        insert_call_fn(row)

    loop_total = sum(r["cost_usd"] for r in rows[:1604])
    duplicate_waste = sum(r["cost_usd"] for r in rows[:1604]) - (4 * rows[0]["cost_usd"])
    triage_spend = sum(r["cost_usd"] for r in rows[1604:])
    triage_mini = 360 * compute_simulated_cost("gpt-4o-mini", 120_000, 17_282)
    overspend = triage_spend - triage_mini

    return {
        "agent_id": NORTHSTAR_AGENT_ID,
        "total_calls": len(rows),
        "total_spend_usd": round(loop_total + triage_spend, 4),
        "duplicate_loop_waste_usd": round(duplicate_waste, 4),
        "overprovisioned_waste_usd": round(overspend, 4),
        "total_recoverable_usd": round(duplicate_waste + overspend, 4),
    }
