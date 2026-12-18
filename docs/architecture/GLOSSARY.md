# BurnBrake Domain Glossary

Canonical ubiquitous language shared across backend modules, database schema, API contracts, tests, and the operator UI.

- **Virtual Key (`bb_live_...`)**: A BurnBrake-issued proxy bearer token stored as a cryptographic hash and bound immutably to one `Agent` and one encrypted `Upstream Credential`. Agents never hold raw provider keys.
- **Upstream Credential**: An encrypted third-party LLM API key (OpenAI, Anthropic, Google Gemini) managed on the BurnBrake server and decrypted only in memory during approved dispatch.
- **Agent**: A logical AI workload or service identity (`agent_id`) governed by a single `Agent Policy`, authenticated via its `Virtual Key`.
- **Agent Policy**: The deterministic rule set attached to an `Agent`: `budget_limit_usd`, `rate_limit_rpm`, `allowed_purpose`, `breaker_enabled`, `auto_downgrade`, `is_paused`, and `circuit_tripped`.
- **Allowed Purpose (`allowed_purpose`)**: A declarative natural-language specification of the work an `Agent` is permitted to perform (e.g., *"Summarize customer support tickets and draft refunds"*).
- **Off-Scope / Ulterior Use**: Any prompt whose intent falls outside the `Agent`'s `Allowed Purpose`, rejected immediately before dispatch with `HTTP 403`.
- **Spend Cap (`budget_limit_usd`)**: The hard maximum cumulative USD an `Agent` may spend within its policy window, enforced atomically before dispatch.
- **Projected Spend**: Live forward estimate of an `Agent`'s spend calculated from its observed rolling burn velocity (`$/hour`), paired with **Time to Cap Exhaustion**.
- **Circuit Breaker**: Automated `5-in-5m` runaway loop protection combining exact-repeat caching and semantic vector similarity (`> 0.92`) to trip `circuit_tripped = true` and refuse subsequent retries (`HTTP 429`).
- **Auto-Downgrade & Frontier Fallback**: Routing low-complexity requests from frontier models to economical tiers (`gpt-4o-mini`, `claude-3-5-haiku`, `gemini-3.5-flash-lite`) using real per-model pricing, with automatic retry on the frontier model if the downgraded response fails JSON or tool-call validation.
- **Global Guardrails (`workbench_enabled`)**: System-wide enforcement toggle. When `Off`, requests pass through unblocked while persisted `circuit_tripped` / `is_paused` states remain visible as `Bypassed`.
