# ADR-003: Live Burn-Rate Spend Projection & Tiered Routing with Frontier Fallback

- **Status:** Accepted
- **Date:** 2026-12-18

## Context
1. Existing `/about` projections used a static frontend slider rather than live spend velocity against each agent's budget cap.
2. Existing `proxy.py` used two flat simulated prices (`cheap` vs `gpt-4o`) and downgraded blindly without validating whether the cheaper model preserved JSON schema or tool-call outputs.

## Decision
1. **Live Cap-Tied Spend Projection:** Compute each agent's rolling burn velocity (`$/hour` over recent active window) in the analytics engine to expose `burn_rate_per_hour`, `projected_24h_usd`, `projected_eom_usd`, and `hours_to_cap_exhaustion` alongside `budget_limit_usd`.
2. **Real Per-Model Pricing Catalog:** Replace the 2-tier flat cost formula with a structured pricing registry covering OpenAI (`gpt-4o`, `gpt-4o-mini`, `o3-mini`), Anthropic (`claude-3-5-sonnet`, `claude-3-5-haiku`), and Google (`gemini-2.5-pro`, `gemini-2.5-flash`, `gemini-3.5-flash-lite`).
3. **Complexity Routing with Automatic Frontier Fallback:** Route routine prompts (`complexity < 4`) to the provider's low-cost tier, then validate structural output requirements (`response_format` JSON validity or requested `tools` invocation). If validation fails, automatically retry once on the originally requested frontier model and record the fallback telemetry.

## Consequences
- Gives operators actionable early warnings before budgets are exhausted.
- Eliminates silent quality regressions when auto-downgrading structured or tool-using agents.
