# PRD v2: BurnBrake — Verifiable AI Spend Control Center

## Problem Statement

As an engineering or FinOps operator running AI agents, I want a true middleman control center between my applications and LLM providers so I can cap spend, prevent ulterior/off-scope use of company API keys, stop frontier models from being wasted on menial tasks, trigger automated circuit breakers on runaway loops, and see real projected spend before budgets blow up. Today, callers still pass raw upstream keys with spoofable headers, off-scope prompts pass unchecked, projections are static estimates rather than live burn-rate calculations, downgraded responses lack structural fallback validation, and tests rely heavily on in-memory mocks rather than real database, UI, and end-to-end verification.

## Solution

BurnBrake becomes an authenticated, verifiable middleman AI gateway and operator control center:
1. **Server-Managed Virtual Keys:** Operators store encrypted upstream provider keys once and issue per-agent `bb_live_...` virtual keys so callers cannot spoof identity or bypass BurnBrake.
2. **Purpose-Bound Guardrails:** Each agent declares an `allowed_purpose`; off-scope prompts are hard-blocked (`HTTP 403`) before dispatch and surfaced in live telemetry.
3. **Cap-Tied Projected Spend:** BurnBrake calculates real-time burn velocity (`$/hour`), projected 24h/30-day spend, and time-to-cap exhaustion per agent and fleet-wide.
4. **Validated Auto-Downgrade:** Trivial tasks route to economical models using accurate per-model pricing, and automatically fall back to the frontier model if JSON or tool-call output validation fails.
5. **Tightened Control Center & Multi-Layer Testing:** The frontend strips demo clutter in favor of real operator workflows, backed by backend unit/integration tests, Vitest component tests, and Playwright end-to-end tests.

## User Stories

1. As an operator, I want to add an encrypted upstream provider credential (OpenAI, Anthropic, or Gemini) in BurnBrake, so that agent runtimes never hold raw provider API keys.
2. As an operator, I want to generate a BurnBrake virtual key (`bb_live_...`) bound to a specific agent, so that every proxy call is cryptographically attributed to that agent and cannot spoof another agent's identity.
3. As an operator, I want to revoke or rotate a virtual key with one click, so that a compromised or misbehaving service is cut off immediately.
4. As an operator, I want to define an `allowed_purpose` description for each agent, so that BurnBrake knows what work that agent is authorized to perform.
5. As an operator, I want BurnBrake to hard-block (`HTTP 403`) prompts that violate an agent's `allowed_purpose` before upstream dispatch, so that company AI budgets cannot be abused for ulterior tasks.
6. As an operator, I want to see blocked off-scope attempts in the live firewall stream and call log with the reason and prevented cost, so that I can audit misuse immediately.
7. As an operator, I want to set a hard dollar budget cap and RPM limit per agent, so that no runaway job can exceed its allocated spend.
8. As an operator, I want BurnBrake to compute live burn velocity (`$/hr`), projected spend, and estimated time until budget cap exhaustion for each agent, so that I can intervene before a cap is hit.
9. As an operator, I want to see fleet-wide projected spend vs. total configured caps in the Control Center header/summary, so that I know overall runway at a glance.
10. As an operator, I want BurnBrake to automatically trip an agent's circuit breaker when it enters a semantic retry loop (`5-in-5m`), so that stuck agents stop burning credits within milliseconds of tripping.
11. As an operator, I want BurnBrake to evaluate prompt complexity and route menial tasks to economical models using accurate per-model token pricing, so that cost savings are real and accurately measured.
12. As an operator, I want BurnBrake to automatically fall back to the requested frontier model if a downgraded response fails JSON schema or tool-call validation, so that cost optimization never breaks production agent reliability.
13. As an operator, I want a focused Control Center UI without fake or redundant demo clutter, so that every metric, alert, and action reflects real system state.
14. As an engineer, I want an automated test suite covering proxy gates, real Postgres/pgvector behavior, frontend state/components, and full browser E2E workflows, so that every advertised feature is provably working.

## Implementation Decisions

- **Virtual Key & Credential Vault Module:** Extracts key generation, SHA-256 token lookup, symmetric encryption/decryption of upstream provider credentials, and revocation into a deep isolated backend module. Proxy authentication validates `Authorization: Bearer bb_live_...` and binds `agent_id` from the key record.
- **Purpose Enforcement Module:** Deep module accepting `(prompt, allowed_purpose)` and returning a structured allow/block decision (`OFF_SCOPE`) with confidence score. Enforced in Gate 2 of the proxy pipeline before budget reservation or upstream dispatch, returning `HTTP 403`.
- **Pricing & Complexity Router Module:** Centralizes per-model input/output pricing across OpenAI, Anthropic, and Gemini, inline complexity classification, and structural output verification (`response_format` JSON parsing / `tools` call presence) with single-retry frontier fallback.
- **Spend Projection Engine:** Deep analytics module computing rolling burn velocity, projected spend windows (`24h`, `30d`), and `time_to_cap_hours` from persisted `llm_calls` and `agent_policies`.
- **Database Schema Extensions:** Adds `upstream_credentials`, `virtual_keys`, `agent_policies.allowed_purpose`, and `llm_calls.block_reason` / `fallback_triggered` columns while preserving backward compatibility on existing telemetry queries.
- **Frontend Tightening:** Updates the Control Center (`Live monitor`, `Agents and budgets`, `Routing pipeline`, `Cost audit`, `Autopsy report`) to support virtual key issuance/revocation, `allowed_purpose` configuration, `403` off-scope telemetry, and live cap-exhaustion projections.

## Testing Decisions

- **Good test philosophy:** Test external behavior through public module interfaces, HTTP endpoints, and rendered UI interactions — never assert internal helper calls or private state.
- **Backend tests (`pytest`):**
  - Unit & concurrency tests for the Virtual Key vault, Purpose Enforcement gate, Pricing/Fallback router, Spend Projection math, and `_ReservationTracker`.
  - Integration tests against real FastAPI `TestClient` + PostgreSQL/`pgvector` (guarded cleanly when `DATABASE_URL` is configured, plus deterministic contract tests).
- **Frontend tests (`Vitest` + `@testing-library/react`):** Test key UI components (`SpendTicker`, `CallLogTable`, `Agents` policy/key flows, `liveStore` state updates) with mocked HTTP boundaries only.
- **End-to-End tests (`Playwright`):** Verify critical operator flows end-to-end (create virtual key -> configure purpose & cap -> trigger off-scope `403` + loop `429` -> inspect projected spend and call log).

## Out of Scope

- Multi-organization SSO / OAuth login flows (single-workspace operator console with operator key).
- Mid-stream SSE chunked token cutoff (aborting an in-progress streaming HTTP response).
- Multi-region Redis distributed reservation clustering.

## Further Notes

- Existing `Continuous demo` / sandbox simulation may remain accessible under an explicit sandbox trigger for offline evaluation, cleanly separated from live Virtual Key operator workflows.
