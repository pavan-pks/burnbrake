from typing import Any

from agents.schemas import BurnBrakeState, RedundancyFlag, RedundancyOutput
from database import get_calls_for_agent, get_redundant_pairs


def redundancy_detector_node(state: BurnBrakeState) -> dict[str, Any]:
    """
    LangGraph Node 1: Detect semantically redundant loop calls (cosine similarity > 0.92)
    and structural prompt bloat (tokens_in > 2000 and tokens_in > tokens_out * 15).
    """
    try:
        pairs = get_redundant_pairs(state.agent_id, state.lookback_hours)
        calls = get_calls_for_agent(state.agent_id, state.lookback_hours)

        flags: list[RedundancyFlag] = []
        seen_duplicate_ids: set[int] = set()
        total_waste = 0.0

        for pair in pairs:
            cid2 = int(pair["call_id_2"])
            if cid2 in seen_duplicate_ids:
                continue
            seen_duplicate_ids.add(cid2)
            wasted = float(pair["wasted_usd"])
            total_waste += wasted
            flags.append(
                RedundancyFlag(
                    call_id_1=int(pair["call_id_1"]),
                    call_id_2=cid2,
                    similarity_score=float(pair["similarity_score"]),
                    wasted_usd=round(wasted, 6),
                    root_cause=(
                        f"Semantic loop detected (cosine similarity {pair['similarity_score']:.2%}) "
                        f"matching earlier call #{pair['call_id_1']}."
                    ),
                    recommendation=(
                        "Enable BurnBrake Circuit Breaker to halt identical retries after 3 calls "
                        "and cache repeated agent queries."
                    ),
                )
            )

        bloat_flags_count = 0
        for call in calls:
            tokens_in = int(call.get("tokens_in") or 0)
            tokens_out = int(call.get("tokens_out") or 0)
            if tokens_in > 2000 and tokens_in > tokens_out * 15:
                bloat_flags_count += 1
                cid = int(call["id"])
                wasted_bloat = 0.0 if cid in seen_duplicate_ids else float(call.get("cost_usd") or 0.0) * 0.5
                total_waste += wasted_bloat
                flags.append(
                    RedundancyFlag(
                        call_id_1=cid,
                        call_id_2=cid,
                        similarity_score=1.0,
                        wasted_usd=round(wasted_bloat, 6),
                        root_cause=(
                            f"Structural prompt bloat: {tokens_in} input tokens vs {tokens_out} output tokens "
                            "(>15x ratio)."
                        ),
                        recommendation=(
                            "Trim system instructions or summarize conversation history before sending to the model."
                        ),
                    )
                )

        output = RedundancyOutput(
            flags=flags,
            total_waste_usd=round(total_waste, 6),
            bloat_flags_count=bloat_flags_count,
        )
        return {"redundancy_output": output, "node_error": None}
    except Exception as exc:
        return {
            "redundancy_output": RedundancyOutput(error=str(exc)),
            "node_error": f"redundancy_detector_error: {exc}",
        }
