import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


def test_projection_calculates_burn_rate_projected_24h_and_hours_to_cap():
    from projections import compute_spend_projection

    calls = [
        {"cost_usd": 0.50, "is_blocked": False, "timestamp": "2026-12-18T10:00:00+00:00"},
        {"cost_usd": 0.50, "is_blocked": False, "timestamp": "2026-12-18T11:00:00+00:00"},
        {"cost_usd": 0.00, "is_blocked": True, "timestamp": "2026-12-18T11:30:00+00:00"},
    ]
    # $1.00 spent over 1.0 hour = $1.00/hr; remaining cap = $4.00 -> 4.0 hours to exhaustion
    proj = compute_spend_projection(calls, budget_limit_usd=5.0)
    assert proj["burn_rate_per_hour"] == 1.0
    assert proj["projected_24h_usd"] == 24.0
    assert proj["remaining_budget_usd"] == 4.0
    assert proj["hours_to_cap_exhaustion"] == 4.0


def test_projection_handles_zero_spend_and_exhausted_cap():
    from projections import compute_spend_projection

    zero = compute_spend_projection([], budget_limit_usd=10.0)
    assert zero["burn_rate_per_hour"] == 0.0
    assert zero["projected_24h_usd"] == 0.0
    assert zero["hours_to_cap_exhaustion"] is None

    exhausted = compute_spend_projection(
        [
            {"cost_usd": 6.0, "is_blocked": False, "timestamp": "2026-12-18T10:00:00+00:00"},
            {"cost_usd": 6.0, "is_blocked": False, "timestamp": "2026-12-18T11:00:00+00:00"},
        ],
        budget_limit_usd=10.0,
    )
    assert exhausted["remaining_budget_usd"] == 0.0
    assert exhausted["hours_to_cap_exhaustion"] == 0.0
