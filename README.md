# BurnBrake

<div align="center">
  <img src="frontend/public/favicon.svg" alt="BurnBrake logo" width="56" height="56" />
  <p><strong>Inline AI Spend Circuit Breaker, Virtual Key Vault, and LangGraph Cost Auditor</strong></p>

  <p>
    <a href="https://github.com/pavan-pks/burnbrake/actions/workflows/ci.yml"><img src="https://github.com/pavan-pks/burnbrake/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <img src="https://img.shields.io/badge/Zyrelyx_Hackathon-Dec_2026-d9381e?style=flat-square" alt="Zyrelyx Hackathon Dec 2026" />
    <img src="https://img.shields.io/badge/License-MIT-6a6a6a?style=flat-square" alt="MIT License" />
  </p>

  <p>
    <a href="https://burnbrake-coral.vercel.app">Live App (Vercel)</a> ·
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

**BurnBrake** is an OpenAI-compatible HTTP proxy (`POST /proxy/v1/chat/completions`) and dark-mode SaaS control center (`frontend/`) that sits between AI applications and upstream LLM providers (OpenAI, Anthropic, Google Gemini, Groq). Every request clears deterministic pre-dispatch gates on **both streaming (`stream=True`) and non-streaming** paths before upstream billing occurs, while a 3-node LangGraph workflow (`POST /api/audit`) analyzes historical spend without double-counting and returns per-node execution traces.

### Implemented Capabilities

- **Virtual Keys & Encrypted Custody (`backend/vault.py`):** Operators store encrypted upstream API keys (`cryptography.fernet`) in PostgreSQL (`upstream_credentials`) and issue per-agent `bb_live_...` virtual keys (`virtual_keys`). Proxy requests resolve `agent_id` from the key hash, ignore spoofed `X-Agent-ID` headers, and reject revoked or undecryptable keys with OpenAI-shaped `HTTP 401`.
- **Purpose-Bound Blocking (`backend/purpose_guard.py`):** Agents can declare an `allowed_purpose`. Off-scope prompts are blocked before dispatch with `HTTP 403` (`off_scope_purpose`), logged with `block_reason`, and streamed over SSE.
- **Loop & Cap Circuit Breakers (`backend/proxy.py`):**
  - Exact normalized repeat prompts short-circuit in memory (`_PromptLoopCache`) on the 4th+ call in 5 minutes (`HTTP 429`).
  - Semantic duplicates trip via 768-dim `pgvector` HNSW cosine similarity (`> 0.92`, `>= 3` similar calls in 5m).
  - `_ReservationTracker` uses a `threading.Lock()` over `(db_spend + in_flight_spend + reserved_cost)` and `(db_rpm + in_flight_calls)` so concurrent bursts do not overshoot caps.
- **Complexity Auto-Downgrade & Fast-Path Downgrade (`backend/proxy.py`):** Routine prompts downgrade to economical tiers (`gpt-4o-mini`, `claude-3-5-haiku`, `gemini-3.5-flash-lite`, `groq/llama-3.1-8b-instant`) using `MODEL_PRICING_PER_1M`. If a downgraded response fails `response_format: {"type": "json_object"}` parsing or `tool_choice: "required"`, BurnBrake automatically retries on the requested frontier model and bills both attempts.
- **Shadow & Fail-Mode Contracts (`backend/proxy.py`):** Per-agent `enforcement_mode` (`"enforce"` | `"shadow"`) lets teams dry-run Purpose Guard and Loop/Cap rules (`WOULD_BLOCK_403` / `WOULD_BLOCK_429`) before blocking live traffic, while `fail_mode` (`"open"` | `"closed"`) controls whether internal proxy timeouts (> `2.0s`) bypass upstream or return `HTTP 503`.
- **Live Cap-Tied Projections (`backend/projections.py`):** `GET /api/projections` computes rolling `$/hr` burn rate, projected 24h/30d spend, and `hours_to_cap_exhaustion` per agent and fleet-wide.
- **3-Node LangGraph Cost Autopsy (`backend/graph.py`, `backend/agents/`):** `redundancy_detector` -> `complexity_auditor` (`model_router`, using `groq/llama-3.1-8b-instant` when `GROQ_API_KEY` is set, else `gemini/gemini-3.5-flash-lite`, with deterministic heuristic fallback) -> `report_generator`. Duplicate call IDs are excluded downstream so `grand_total_usd <= total_spend`, and `POST /api/audit` returns `trace` (`total_ms`, per-node `status`/`error`).
- **Standalone External App (`demo-company/`):** **Northstar Desk AI** (`demo-company/index.html`) sends real HTTP requests to BurnBrake's proxy to demonstrate `200`, `403`, and `429` enforcement side-by-side with BurnBrake Console.

---

## Architecture

```mermaid
flowchart LR
  C["Caller (bb_live_... or Upstream Key)"] --> P["POST /proxy/v1/chat/completions (stream & non-stream)"]
  P --> V["Vault Auth (resolve bb_live_ -> bound agent_id, 401 if revoked)"]
  V --> G1["1. Kill Switch (is_paused / circuit_tripped -> 429)"]
  G1 --> G2["2. Purpose Guard (allowed_purpose -> 403 off_scope_purpose)"]
  G2 --> G3["3. Loop Breaker (_PromptLoopCache + pgvector > 0.92 -> 429)"]
  G3 --> G4["4. Atomic Budget & RPM (_ReservationTracker -> 429)"]
  G4 --> G5["5. Fast-Path Downgrade + JSON/Tool Fallback"]
  G5 --> L["litellm.acompletion (in-memory key)"]
  P --> SSE["GET /api/stream (SSE)"]
  DB[("Neon PostgreSQL + pgvector")] <--> P
  DB <--> PROJ["GET /api/projections"]
  DB <--> LG["POST /api/audit (LangGraph + trace)<br/>redundancy_detector -> complexity_auditor -> report_generator"]
```

### Architecture Planes & Production Roadmap

- **Data Plane (Inline Proxy, ~10.7 ms median block):** Synchronous/async-guarded pre-dispatch firewall (`POST /proxy/v1/chat/completions`) enforcing Vault Auth (`401`), Kill Switch (`429`), Purpose Guard (`403`), Loop & Atomic Cap (`429`), and **Fast-Path Downgrade** with explicit `enforcement_mode` (`enforce`/`shadow`) and `fail_mode` (`open`/`closed`) contracts.
- **Control / Audit Plane (Async 3-Node LangGraph):** Out-of-band `POST /api/audit` workflow (`redundancy_detector -> complexity_auditor -> report_generator`) that quantifies historical waste and model over-provisioning without adding latency to live inference.

**Known Trade-offs & Roadmap**
- Redis / Postgres advisory locks for multi-replica `_ReservationTracker` & `_PromptLoopCache`
- AWS KMS / Vault integration + Fernet master-key rotation
- Full RBAC & policy-change audit trail
- Slack / PagerDuty webhooks on circuit trip & 80% budget threshold
- Provider billing reconciliation API

### Repository Layout

| Path | Contents |
| :--- | :--- |
| `backend/` | `main.py`, `proxy.py`, `vault.py`, `purpose_guard.py`, `projections.py`, `database.py`, `embeddings.py`, `events.py`, `graph.py`, `victim_agent.py`, `schema.sql`, `agents/`, `tests/` |
| `frontend/` | Dark-mode SaaS React 18 + Vite 5 + TypeScript + Recharts (`Home`, `Console`, `Audit`, `Docs`, `About`) + Vitest (`src/__tests__/App.test.tsx`) |
| `demo-company/` | Standalone **Northstar Desk AI** sample app wired to `/proxy/v1/chat/completions` |
| `.github/workflows/ci.yml` | `backend`, `postgres-integration` (`pgvector/pgvector:pg16`), and `frontend` jobs |

---

## Verification & Reproducible Benchmarks

| Suite | Command | Observed Result | Scope / Conditions |
| :--- | :--- | :--- | :--- |
| Backend unit & API | `pytest tests -v` | **24 passed, 2 skipped** | Uses `InMemoryFakeDB` (with time windows) + mocked `litellm.acompletion`; `test_postgres_integration.py` skips when `TEST_DATABASE_URL` is unset |
| Real PostgreSQL + `pgvector` | `pytest tests/test_postgres_integration.py -v` | **2 tests** (runs in CI) | Runs against `pgvector/pgvector:pg16` in `.github/workflows/ci.yml` (`postgres-integration` job) |
| Frontend build & tests | `npm run build && npm test` | **4 passed** | `tsc --noEmit`, `vite build`, and Vitest (`App.test.tsx`) |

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
  block_median_ms: 10.7
  block_p95_ms: 11.91
  downgrade_median_ms: 421.24
  unprotected_usd: 0.0805
  actual_usd: 0.0126
  saved_usd: 0.0679
  savings_pct: 84.3
```

---

## Setup & Environment

### Self-Host Locally (Docker Compose)
```bash
cp .env.example .env
docker compose up --build
# Frontend: http://localhost:5173 | Backend API: http://localhost:8000/docs
```

```powershell
# Windows quick start (starts backend :8000 and frontend :5173)
.\start.bat
```

Manual setup:
```bash
# 1. Backend
cd backend
python -m venv .venv
# Linux/macOS: source .venv/bin/activate | Windows: .venv\Scripts\activate
pip install -r requirements.txt pytest
cp .env.example .env
uvicorn main:app --reload --port 8000

# 2. Frontend (set VITE_API_URL in .env.local for deployed Vercel builds)
cd ../frontend
npm install
cp .env.local.example .env.local
npm run dev
```

| Variable | Purpose |
| :--- | :--- |
| `DATABASE_URL` | PostgreSQL connection string (`pgvector` required) |
| `BURNBRAKE_ENCRYPTION_KEY` | Required secret for Fernet encryption of `upstream_credentials` |
| `GROQ_API_KEY` | Optional; routes LangGraph audit calls to `groq/llama-3.1-8b-instant` |
| `GEMINI_API_KEY` | Optional; used for `gemini-embedding-001` embeddings and fallback audit LLM |
| `OPERATOR_API_KEY` | Optional; when set, mutating, audit, and call-log routes require `X-Operator-Key` (enter in the Console top bar) |
| `ALLOW_UNAUTHENTICATED_PROXY` | Optional (`true`/`false`); defaults open only when `OPERATOR_API_KEY` is unset |
| `ALLOWED_ORIGINS` | Comma-separated CORS origins (defaults to `*`) |
| `VITE_API_URL` | Frontend build-time backend URL (e.g. `https://burnbrake.onrender.com`) |

---

## Third-Party Attribution & License

Built during the Zyrelyx Global AI Hackathon (**Dec 1 – Dec 31, 2026**). Open-source and external components used: FastAPI, Uvicorn, Pydantic, LiteLLM, LangGraph, `psycopg`, `pgvector`, `cryptography`, Neon PostgreSQL, Google Gemini (`google-genai`), Groq, React, Vite, Recharts, `react-markdown`, Vitest, and Shields.io.

- **Author:** Pavan (`pavan-pks`) · **License:** [MIT](LICENSE)
