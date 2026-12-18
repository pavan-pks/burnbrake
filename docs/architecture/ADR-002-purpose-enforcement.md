# ADR-002: Purpose-Bound Intent Gate for Preventing Ulterior API Use

- **Status:** Accepted
- **Date:** 2026-12-18

## Context
Budget caps and loop breakers stop runaway repetition, but do not stop an agent or compromised key from using a company LLM budget for unrelated tasks (e.g., personal code generation, creative writing, or off-domain queries).

## Decision
Each `Agent Policy` defines an optional `allowed_purpose` statement (and optional domain tags).
- When `allowed_purpose` is configured and Guardrails are `On`, every incoming prompt passes through a **Purpose Enforcement Gate** before budget reservation or upstream dispatch.
- The gate evaluates semantic alignment between the prompt and `allowed_purpose` (using embedding similarity + deterministic/lightweight intent classification).
- Prompts classified as off-scope / ulterior are **hard-blocked immediately with `HTTP 403`** (`error.code = "off_scope_purpose"`), logged in `llm_calls` (`is_blocked = true`, `block_reason = "OFF_SCOPE"`), and broadcast over `/api/stream` so operators see the attempted misuse in real time.

## Consequences
- Enforces strict task-scoped AI usage per agent.
- Requires clear, well-calibrated `allowed_purpose` descriptions and configurable similarity thresholds tested against real on-scope and off-scope examples to avoid false positives.
