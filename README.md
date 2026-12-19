# BurnBrake

<div align="center">
  <p><strong>Inline AI Spend Circuit Breaker, Virtual Key Vault, and LangGraph Cost Auditor</strong></p>

  <p>
    <a href="https://github.com/pavan-pks/burnbrake/actions/workflows/ci.yml"><img src="https://github.com/pavan-pks/burnbrake/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <img src="https://img.shields.io/badge/Zyrelyx_Hackathon-Dec_2026-d9381e?style=flat-square" alt="Zyrelyx Hackathon Dec 2026" />
    <img src="https://img.shields.io/badge/License-MIT-6a6a6a?style=flat-square" alt="MIT License" />
  </p>

  <p>
    <a href="https://burnbrake.onrender.com">Live API (Render)</a> ·
    <a href="https://burnbrake.onrender.com/docs">Swagger /docs</a> ·
    <a href="https://youtu.be/ko4wxnijDek">Demo Video</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#verification--reproducible-benchmarks">Benchmarks &amp; Tests</a> ·
    <a href="#setup--environment">Setup</a>
  </p>
</div>

---

## Overview

**BurnBrake** is a FastAPI OpenAI-compatible HTTP proxy (`POST /proxy/v1/chat/completions`) that sits between AI applications and upstream LLM providers (OpenAI, Anthropic, Google Gemini, Groq). Every request clears deterministic pre-dispatch gates before upstream billing occurs, while a 3-node LangGraph workflow (`POST /api/audit`) analyzes historical spend without double-counting.

### Implemented Capabilities

- **Virtual Keys & Encrypted Custody (`backend/vault.py`):** Operators store encrypted upstream API keys (`cryptography.fernet`) in PostgreSQL (`upstream_credentials`) and issue per-agent `bb_live_...` virtual keys (`virtual_keys`). Proxy requests resolve `agent_id` from the key hash, ignore spoofed `X-Agent-ID` headers, and reject revoked keys with `HTTP 401`.
- **Purpose-Bound Blocking (`backend/purpose_guard.py`):** Agents can declare an `allowed_purpose`. Off-scope prompts are blocked before dispatch with `HTTP 403` (`OFF_SCOPE`), logged with `block_reason`, and streamed over SSE.
- **Loop & Cap Circuit Breakers (`backend/proxy.py`):**
  - Exact normalized repeat prompts short-circuit in memory (`_PromptLoopCache`) on the 4th+ call in 5 minutes (`HTTP 429`).
  - Semantic duplicates trip via 768-dim `pgvector` HNSW cosine similarity (`> 0.92`, 5-in-5m).
  - `_ReservationTracker` uses a `threading.Lock()` over `(db_spend + in_flight_spend)` and `(db_rpm + in_flight_calls)` so concurrent bursts do not overshoot caps.
- **Complexity Auto-Downgrade & Frontier Fallback (`backend/proxy.py`):** Routine prompts downgrade to economical tiers (`gpt-4o-mini`, `claude-3-5-haiku`, `gemini-3.5-flash-lite`, `groq/llama-3.1-8b-instant`) using `MODEL_PRICING_PER_1M`. If a downgraded response fails `response_format: {"type": "json_object"}` parsing or `tool_choice: "required"`, BurnBrake automatically retries on the requested frontier model.
- **Live Cap-Tied Projections (`backend/projections.py`):** `GET /api/projections` computes rolling `$/hr` burn rate, projected 24h/30d spend, and `hours_to_cap_exhaustion` per agent and fleet-wide.
- **3-Node LangGraph Cost Autopsy (`backend/graph.py`, `backend/agents/`):** `redundancy_detector` -> `model_router` (uses `groq/llama-3.1-8b-instant` when `GROQ_API_KEY` is set, else `gemini/gemini-3.5-flash-lite`, with deterministic heuristic fallback) -> `report_generator`. Duplicate call IDs are excluded downstream so `grand_total_usd <= total_spend`.

---

## Architecture

```mermaid
flowchart LR
  C["Caller (bb_live_... or Upstream Key)"] --> P["POST /proxy/v1/chat/completions"]
  P --> V["Vault Auth (resolve bb_live_ -> bound agent_id, 401 if revoked)"]
  V --> G1["1. Kill Switch (is_paused / circuit_tripped -> 429)"]
  G1 --> G2["2. Purpose Guard (allowed_purpose -> 403 OFF_SCOPE)"]
  G2 --> G3["3. Loop Breaker (_PromptLoopCache + pgvector > 0.92 -> 429)"]
  G3 --> G4["4. Atomic Budget & RPM (_ReservationTracker -> 429)"]
  G4 --> G5["5. Auto-Downgrade + JSON/Tool Frontier Fallback"]
  G5 --> L["litellm.acompletion (in-memory key)"]
  P --> SSE["GET /api/stream (SSE)"]
  DB[("Neon PostgreSQL + pgvector")] <--> P
  DB <--> PROJ["GET /api/projections"]
  DB <--> LG["POST /api/audit (LangGraph)<br/>redundancy_detector -> model_router -> report_generator"]
```

---

## Verification & Reproducible Benchmarks

| Suite | Command | Observed Result | Scope / Conditions |
| :--- | :--- | :--- | :--- |
| Backend unit & API | `pytest tests -v` | **18 passed, 2 skipped** | Uses `InMemoryFakeDB` + mocked `litellm.acompletion`; `test_postgres_integration.py` skips when `TEST_DATABASE_URL` is unset |
| Real PostgreSQL + `pgvector` | `pytest tests/test_postgres_integration.py -v` | **2 tests** (runs in CI) | Runs against `pgvector/pgvector:pg16` in `.github/workflows/ci.yml` (`postgres-integration` job) |

### Deterministic Gate Evaluation (`python tests/eval_gates.py`)

| Gate | Cases | Key Metric | False-Positive Rate |
|---|---:|---|---|
| Purpose Guard (`OFF_SCOPE` / HTTP 403) | 20 | Precision 100.0% / Recall 100.0% | 0.0% (0/10) |
| Exact-Prompt Loop Breaker (`_PromptLoopCache` / HTTP 429) | 15 | Retry Catch Rate 100.0% | 0.0% |
| Frontier Fallback Validator (`_needs_frontier_fallback`) | 8 | Accuracy 100.0% | — |

### In-Process Proxy Benchmark (`python tests/benchmark_proxy.py`)

```text
=== BurnBrake Inline Proxy Benchmark (In-Process TestClient) ===
  total_requests: 50
  loop_requests: 30
  blocked_429: 27
  downgraded_200: 20
  block_median_ms: 8.73
  block_p95_ms: 13.06
  downgrade_median_ms: 461.35
  unprotected_usd: 0.0805
  actual_usd: 0.0126
  saved_usd: 0.0679
  savings_pct: 84.3
```

---

## Setup & Environment

```powershell
# Windows quick start (starts FastAPI + opens /docs)
.\start.bat
```

Manual setup:
```bash
cd backend
python -m venv .venv
# Linux/macOS: source .venv/bin/activate | Windows: .venv\Scripts\activate
pip install -r requirements.txt pytest
cp .env.example .env
uvicorn main:app --reload --port 8000
```

| Variable | Purpose |
| :--- | :--- |
| `DATABASE_URL` | PostgreSQL connection string (`pgvector` required) |
| `BURNBRAKE_ENCRYPTION_KEY` | Secret used for Fernet encryption of `upstream_credentials` |
| `GROQ_API_KEY` | Optional; routes LangGraph audit calls to `groq/llama-3.1-8b-instant` |
| `GEMINI_API_KEY` | Optional; used for `gemini-embedding-001` embeddings and fallback audit LLM |
| `OPERATOR_API_KEY` | Optional; when set, mutating endpoints require `X-Operator-Key` |
| `ALLOWED_ORIGINS` | Comma-separated CORS origins (defaults to `*`) |

---

## Third-Party Attribution & License

Built during the Zyrelyx Global AI Hackathon (**Dec 1 – Dec 31, 2026**). Open-source and external components used: FastAPI, Uvicorn, Pydantic, LiteLLM, LangGraph, `psycopg`, `pgvector`, `cryptography`, Neon PostgreSQL, Google Gemini (`google-genai`), Groq, and Shields.io.

- **Author:** Pavan (`pavan-pks`) · **License:** [MIT](LICENSE)
