"""Live burn-rate spend projection and cap-exhaustion runway engine."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Optional


def _parse_ts(raw: Any) -> Optional[datetime]:
    if isinstance(raw, datetime):
        return raw
    if not raw:
        return None
    try:
        return datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
    except Exception:
        return None


def compute_spend_projection(
    calls: list[dict[str, Any]],
    budget_limit_usd: float = 0.0,
) -> dict[str, Any]:
    """
    Calculate burn velocity ($/hr), projected 24h/30d spend, and hours to cap exhaustion
    from actual non-blocked calls.
    """
    active = [c for c in calls if not c.get("is_blocked")]
    total_spend = sum(float(c.get("cost_usd") or 0.0) for c in active)
    remaining = max(0.0, float(budget_limit_usd) - total_spend) if budget_limit_usd > 0 else 0.0

    if total_spend <= 0.0 or not active:
        return {
            "current_spend_usd": round(total_spend, 6),
            "budget_limit_usd": round(float(budget_limit_usd), 2),
            "remaining_budget_usd": round(remaining, 6),
            "burn_rate_per_hour": 0.0,
            "projected_24h_usd": 0.0,
            "projected_30d_usd": 0.0,
            "hours_to_cap_exhaustion": 0.0 if (budget_limit_usd > 0 and remaining == 0.0) else None,
        }

    timestamps = [t for c in active if (t := _parse_ts(c.get("timestamp"))) is not None]
    if len(timestamps) >= 2:
        elapsed_hours = (max(timestamps) - min(timestamps)).total_seconds() / 3600.0
    else:
        elapsed_hours = 0.0
    # Clamp minimum window to 5 minutes (1/12 hr) to avoid division spikes on 1-call bursts
    window_hours = max(elapsed_hours, 1.0 / 12.0)
    burn_rate = total_spend / window_hours

    if budget_limit_usd > 0:
        hours_to_cap: Optional[float] = 0.0 if remaining <= 0.0 else round(remaining / burn_rate, 2)
    else:
        hours_to_cap = None

    return {
        "current_spend_usd": round(total_spend, 6),
        "budget_limit_usd": round(float(budget_limit_usd), 2),
        "remaining_budget_usd": round(remaining, 6),
        "burn_rate_per_hour": round(burn_rate, 4),
        "projected_24h_usd": round(burn_rate * 24.0, 4),
        "projected_30d_usd": round(burn_rate * 24.0 * 30.0, 4),
        "hours_to_cap_exhaustion": hours_to_cap,
    }
