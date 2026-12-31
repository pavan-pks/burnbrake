import os
from typing import Any

import litellm

from agents.model_router import select_audit_model

litellm.drop_params = True

from agents.schemas import (
    BurnBrakeState,
    ModelRouterOutput,
    RedundancyOutput,
    ReportOutput,
)
from database import save_report


def _deterministic_fallback_markdown(
    agent_id: str,
    redundancy: RedundancyOutput,
    router: ModelRouterOutput,
    grand_total: float,
) -> str:
    severity = "HIGH" if grand_total > 0.005 else ("MEDIUM" if grand_total > 0 else "LOW")
    return f"""# BurnBrake Cost Autopsy Report — `{agent_id}`

## 1. Executive Summary
- **Agent Audited:** `{agent_id}`
- **Severity:** **{severity}**
- **Repeated Loop & Bloat Waste:** `${redundancy.total_waste_usd:.6f}` ({len(redundancy.flags)} flags)
- **Overprovisioned Model Overspend:** `${router.total_overspend_usd:.6f}` ({len(router.flags)} flags)
- **Total Recoverable Spend:** **`${grand_total:.6f}`**

## 2. Repeated Loop & Bloat Findings
- Detected **{len(redundancy.flags)}** redundancy/bloat flags (`{redundancy.bloat_flags_count}` structural bloat findings).
- Duplicate calls with cosine similarity > 0.92 were deduplicated so each wasted call is counted once.

## 3. Overprovisioned Model Findings
- Detected **{len(router.flags)}** low-complexity calls (complexity < 4/10) routed to expensive models instead of a flash/lite tier.

## 4. Compounding History Growth Risk
- Unchecked agent loops compound quadratically: a 30-step loop costs roughly **9x more** than a 10-step loop because growing conversation history is re-sent on every step.

## 5. Recommended Policy Fixes
1. **Enable Circuit Breaker:** Automatically halt runaway loops after 3 semantically identical calls within 5 minutes.
2. **Enable Auto-Downgrade:** Route low-complexity tasks to `gemini-3.5-flash-lite` (`$0.10/1M` input, `$0.40/1M` output).
3. Click **Apply Recommended Fixes** to activate both protections immediately.
"""


def report_generator_node(state: BurnBrakeState) -> dict[str, Any]:
    """
    LangGraph Node 3: Generate an executive Markdown BurnBrake Cost Autopsy Report
    using gemini-3.5-flash-lite and persist it to the reports table.
    """
    redundancy = state.redundancy_output or RedundancyOutput()
    router = state.router_output or ModelRouterOutput()
    total_waste = float(redundancy.total_waste_usd)
    total_overspend = float(router.total_overspend_usd)
    grand_total = round(total_waste + total_overspend, 6)

    markdown = ""
    llm_error = None

    try:
        prompt = (
            f"Write a concise, CFO-friendly Markdown **BurnBrake Cost Autopsy Report** for agent `{state.agent_id}`.\n\n"
            f"Measured Telemetry:\n"
            f"- Repeated Loop & Bloat Waste: ${total_waste:.6f} ({len(redundancy.flags)} flags, "
            f"{redundancy.bloat_flags_count} bloat flags)\n"
            f"- Overprovisioned Model Overspend: ${total_overspend:.6f} ({len(router.flags)} flags)\n"
            f"- Grand Total Recoverable Waste: ${grand_total:.6f}\n"
            f"- Sample Redundancy Flags: {[f.model_dump() for f in redundancy.flags[:3]]}\n"
            f"- Sample Router Flags: {[f.model_dump() for f in router.flags[:3]]}\n\n"
            "Required Sections:\n"
            "1. Executive Summary (dollar totals and severity)\n"
            "2. Repeated Loop & Bloat Findings\n"
            "3. Overprovisioned Model Findings\n"
            "4. Compounding History Growth Risk (explicitly note how a 30-step loop costs ~9x more than a 10-step loop)\n"
            "5. Recommended Policy Fixes (Circuit Breaker + Auto-Downgrade)\n"
        )
        primary_model = os.getenv("AUDIT_LLM_MODEL", "").strip() or select_audit_model()
        candidates: list[str] = [primary_model]
        if primary_model.startswith("groq/"):
            candidates.extend(["groq/openai/gpt-oss-20b", "groq/llama-3.3-70b-versatile"])
        if os.getenv("GEMINI_API_KEY", "").strip():
            candidates.extend(["gemini/gemini-2.5-flash", "gemini/gemini-3.5-flash-lite"])
        if os.getenv("OPENAI_API_KEY", "").strip():
            candidates.append("openai/gpt-4o-mini")
        candidates = list(dict.fromkeys(candidates))

        last_exc: Exception | None = None
        for model_name in candidates:
            try:
                response = litellm.completion(
                    model=model_name,
                    messages=[{"role": "user", "content": prompt}],
                    num_retries=0,
                    timeout=4,
                )
                markdown = (response.choices[0].message.content or "").strip()
                if markdown:
                    last_exc = None
                    break
            except Exception as candidate_exc:
                last_exc = candidate_exc

        if not markdown:
            if last_exc is not None:
                llm_error = str(last_exc)
            markdown = _deterministic_fallback_markdown(
                state.agent_id, redundancy, router, grand_total
            )
    except Exception as exc:
        llm_error = str(exc)
        markdown = _deterministic_fallback_markdown(
            state.agent_id, redundancy, router, grand_total
        )

    try:
        save_report(
            agent_id=state.agent_id,
            markdown=markdown,
            total_waste_usd=total_waste,
            total_overspend_usd=total_overspend,
            grand_total_usd=grand_total,
        )
    except Exception as db_exc:
        llm_error = f"{llm_error}; db_save_error: {db_exc}" if llm_error else f"db_save_error: {db_exc}"

    return {
        "report_output": ReportOutput(
            markdown=markdown,
            total_waste_usd=round(total_waste, 6),
            total_overspend_usd=round(total_overspend, 6),
            grand_total_usd=grand_total,
            error=llm_error,
        ),
        "node_error": None,
    }
