# BurnBrake

<div align="center">
  <img src="frontend/public/favicon.svg" alt="BurnBrake Severed Loop mark" width="60" height="60" />
  <p><strong>The Real-Time AI Spend Circuit Breaker</strong></p>
  <p><em>Observability is the X-ray. BurnBrake is the surgeon.</em></p>

  <p>
    <a href="https://github.com/pavan-pks/burnbrake/actions/workflows/ci.yml"><img src="https://github.com/pavan-pks/burnbrake/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <img src="https://img.shields.io/badge/Zyrelyx_Hackathon-Dec_2026-d9381e?style=flat-square" alt="Zyrelyx Hackathon Dec 2026" />
    <img src="https://img.shields.io/badge/Measured_Savings-84.3%25-d9381e?style=flat-square" alt="84.3% measured savings" />
    <img src="https://img.shields.io/badge/Invariant_Tests-10%2F10_Passing-181818?style=flat-square" alt="10/10 Invariant Tests Passing" />
    <img src="https://img.shields.io/badge/License-MIT-6a6a6a?style=flat-square" alt="MIT License" />
  </p>

  <p>
    <strong>Live App:</strong> <a href="https://burnbrake-coral.vercel.app">burnbrake-coral.vercel.app</a> ·
    <strong>Live API:</strong> <a href="https://burnbrake.onrender.com">burnbrake.onrender.com</a> ·
    <strong>Swagger Docs:</strong> <a href="https://burnbrake.onrender.com/docs">/docs</a> ·
    <strong>Demo Video:</strong> <a href="https://youtu.be/ko4wxnijDek">YouTube</a> ·
    <a href="#screenshots">Screenshots</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#impact">Benchmarks</a> ·
    <a href="#setup-instructions">Setup</a>
  </p>
</div>

---

## Tagline

**BurnBrake** is an inline AI spend circuit breaker and 3-agent LangGraph cost auditor that stops runaway agent loops, enforces atomic budgets, and auto-downgrades trivial prompts in **~11.6 ms** — with one `base_url` swap.

> **Receipts for Reviewers:**
> - **Hot-path enforcement:** `POST /proxy/v1/chat/completions` runs 4 deterministic gates before upstream dispatch (`litellm.acompletion`).
> - **Multi-agent audit:** `POST /api/audit` runs a 3-node LangGraph `StateGraph` (`redundancy_detector` -> `model_router` -> `report_generator`) with double-counting prevention.
> - **Measured proof:** `10/10` invariant tests pass (`pytest`, including concurrent reservation stress), 50-request benchmark blocks `27/30` loop retries (**84.3% spend saved**), and CI runs `pytest` + `vite build` + `eslint` on every push.

---

## Problem

AI agents don't fail gracefully. A single tool-call loop retries the same `gpt-4o` prompt dozens of times per minute, while trivial classification/formatting tasks default to frontier pricing. Post-hoc LLM observability dashboards act like an **X-ray** — they show you the spike after the provider has already billed you.

---

## Solution

BurnBrake sits inline on the inference path (`POST /proxy/v1/chat/completions`) and cuts off waste *before* upstream billing:

| Mechanism | Passive Observability (X-Ray) | **BurnBrake (Surgeon)** |
| :--- | :--- | :--- |
| **Execution** | Async log ingestion | **Inline proxy before `litellm.acompletion`** |
| **Loop Protection** | Post-hoc alert | **In-memory cache + `pgvector` HNSW (`> 0.92`, `5-in-5m`) -> `429`** |
| **Budget & RPM** | Soft threshold email | **Atomic pre-dispatch reservation (`_ReservationTracker`)** |
| **Model Routing** | Static cost breakdown | **Inline `<0.1 ms` complexity heuristic + LangGraph scorer** |
| **Live Proof** | Total spend counter | **Real-time SSE counterfactual curve (`Unprotected` vs. `Actual`)** |

---

## Key Features

- **4-Stage Inline Proxy (`POST /proxy/v1/chat/completions`):** Drop-in OpenAI-compatible gateway for Python, TypeScript, LangChain, and cURL; provider keys are forwarded in memory and never persisted.
- **Live SSE Telemetry (`GET /api/stream`):** Streams allowed, downgraded, and `HTTP 429`-blocked calls in real time, with a mid-stream **Guardrails: On / Off** switch that preserves stored breaker states (`Bypassed (tripped)` when off).
- **3-Agent LangGraph Cost Audit (`POST /api/audit`):** Scans 24h history for semantic duplicates + bloat, batch-scores complexity (`1–10`), and writes a CFO Markdown report with one-click `Apply fixes`.
- **8-Route Operator Console:** `Live monitor` (`/`), `Agents and budgets` (`/agents`), `Routing pipeline` (`/routing`), `Cost audit` (`/audit`), `Autopsy report` (`/report`), `Tutorial` (`/tutorial`), `SDK and API docs` (`/docs`), and `Models and thesis` (`/about`).

---

## Innovation

1. **Dual-Layer Loop Breaking (`_PromptLoopCache` + `pgvector` HNSW):** Exact normalized repeats short-circuit in-memory on the 4th+ call without hitting embeddings or Postgres; paraphrased loops trip via `768`-dim `gemini-embedding-001` cosine similarity (`> 0.92`, `5-in-5m`).
2. **Inline Complexity-Aware Auto-Downgrade (`_is_low_complexity_prompt`):** Routine prompts downgrade to `gpt-4o-mini` / `claude-3-5-haiku` / `gemini-3.5-flash-lite` while deep architectural/security/proof prompts stay on the requested frontier model.
3. **Non-Overlapping Multi-Agent Audit:** `redundancy_detector` passes duplicate call IDs downstream so `model_router` never double-counts wasted dollars (`grand_total_usd <= total_spend`).

---

## Tech Stack

| Layer | Stack |
| :--- | :--- |
| **Backend & Proxy** | Python 3.11+, FastAPI, Uvicorn, Pydantic, LiteLLM |
| **Multi-Agent & AI** | LangGraph (`StateGraph`), Google Gemini (`gemini-3.5-flash-lite`, `gemini-embedding-001`) |
| **Database & Vector** | Neon PostgreSQL + `pgvector` (`vector(768)` HNSW cosine index), `psycopg` |
| **Frontend** | React 18, TypeScript 5.9, Vite 5, Tailwind CSS 3, Recharts 3, React Flow 12, Geist Sans/Mono |
| **Verification** | `pytest` (`9` invariant tests), FastAPI `TestClient` benchmark, `tsc --noEmit`, ESLint, Playwright |

---

## Architecture

BurnBrake separates hot-path inline enforcement (`proxy.py`), multi-agent retrospective auditing (`graph.py`), and live SSE telemetry (`events.py` -> React `liveStore`).

### Architecture Diagram

Request flow across the 4 firewall gates, Neon `pgvector` persistence, SSE broker, and 3-agent LangGraph audit:

```mermaid
flowchart LR
  A["AI Agents (X-Agent-ID)"] --> B["POST /proxy/v1/chat/completions"]
  B --> G1["1. Kill Switch (is_paused / tripped -> 429)"]
  G1 --> G2["2. Loop Breaker (Fast Cache + pgvector > 0.92 -> 429)"]
  G2 --> G3["3. Atomic Budget & RPM (_ReservationTracker)"]
  G3 --> G4["4. Complexity Auto-Downgrade (Mini / Flash)"]
  G4 --> L["LiteLLM Dispatch (In-Memory Key)"]
  B --> SSE["GET /api/stream (SSE)"]
  DB[("Neon PostgreSQL + pgvector")] <--> B
  DB <--> LG["3-Agent LangGraph Audit (POST /api/audit)<br/>redundancy_detector -> model_router -> report_generator"]
```

<details>
<summary><strong>Deep Dive: How Each Component Works, API Surface & Repository Layout</strong></summary>

1. **4-Stage Firewall (`backend/proxy.py`):**
   - `Guardrails: Off` bypasses enforcement and logs `unprotected_cost_usd == cost_usd` (`saved_usd = 0`) while keeping `circuit_tripped` intact in `agent_policies`.
   - `_ReservationTracker` uses a `threading.Lock()` over `(current_db_spend + in_flight_spend)` and `(current_db_rpm + in_flight_cnt)` so concurrent async bursts cannot overshoot caps.
2. **Bounded `pgvector` Audit (`backend/database.py`, `backend/graph.py`):**
   - `get_redundant_pairs` scans a bounded CTE of the `100` most recent calls per agent (`< 20 ms`), preventing $O(N^2)$ self-join stalls even while `Continuous demo` streams in `asyncio.to_thread`.
   - `model_router_node` scores up to `30` non-duplicate expensive calls (`timeout=10`, falling back to `_heuristic_complexity_score` if an upstream LLM is geo-blocked).
3. **Endpoints:** `POST /proxy/v1/chat/completions`, `GET /api/stream`, `GET/POST /api/workbench/mode`, `GET /api/agents`, `PUT/POST /api/policies/{agent_id}` & `/reset`, `POST /api/audit`, `GET /api/report/{agent_id}`, `GET /api/analytics`.
4. **Layout:** `backend/` (`main.py`, `proxy.py`, `database.py`, `graph.py`, `victim_agent.py`, `schema.sql`, `agents/`, `tests/`), `frontend/src/` (`App.tsx`, `components/`, `pages/`), `docs/screenshots/`, `start.bat`.

</details>

---

## Core AI & Infrastructure Integrations

- **Google Gemini (`gemini-3.5-flash-lite`, `gemini-embedding-001`):** `768`-dim embeddings for semantic loop detection + batched complexity scoring (`1–10`) in `model_router`.
- **Neon PostgreSQL + `pgvector`:** Relational call/policy/report storage + HNSW vector similarity (`vector_cosine_ops`).
- **LangGraph & LiteLLM:** Multi-agent audit `StateGraph` orchestration and unified multi-provider passthrough.

---

## Setup Instructions

```bat
start.bat
```

One-click Windows launcher: verifies Python/Node, initializes `backend\.env` & `backend\.venv`, installs `frontend\node_modules`, clears stale listeners on `:8000` / `:5173`, polls health endpoints, and opens `http://localhost:5173`.

<details>
<summary><strong>Manual Setup & Verification Commands</strong></summary>

1. **DB:** Run `backend/schema.sql` in Neon PostgreSQL (`pgvector` enabled).
2. **Backend:** `cd backend && python -m venv .venv && pip install -r requirements.txt && cp .env.example .env && uvicorn main:app --reload --port 8000`
3. **Frontend:** `cd frontend && npm install && cp .env.local.example .env.local && npm run dev`
4. **Verify:**
   - `backend/.venv/Scripts/python.exe -m pytest backend/tests/test_invariants.py -v`
   - `backend/.venv/Scripts/python.exe backend/tests/benchmark_proxy.py`
   - `cd frontend && npm run build && npm run lint`

</details>

---

## Demo Instructions

> **Evidence note:** **1 batch** / **Continuous demo** runs a **SIMULATED** workload (`victim_agent.py`) so anyone can test loop breaking without API keys; `/proxy/v1/chat/completions` runs the **LIVE** proxy path.

1. Open **Live monitor** (`/`), flip **Guardrails: Off**, and click **Continuous demo (`1x`)** — `Total unprotected` and `Actual billed` climb together.
2. Flip **Guardrails: On** mid-stream — `HTTP 429` blocks and auto-downgrades stream live as counterfactual spend diverges.
3. Visit **Cost audit** (`/audit`) -> click a node or **Run autopsy** -> inspect `Waste breakdown` and `Call cost: frontier vs. downgraded`.
4. Visit **Autopsy report** (`/report`) -> click **Apply fixes** and export `SavingsCard`.

---

## Screenshots

| Live Monitor (`/`) | Cost Audit (`/audit`) | Autopsy Report (`/report`) |
| :---: | :---: | :---: |
| ![Live Monitor](docs/screenshots/monitor.png) | ![Cost Audit](docs/screenshots/audit.png) | ![Autopsy Report](docs/screenshots/report.png) |

---

## Technical Challenges

- **Double-Counting Prevention:** `redundancy_detector` passes excluded call IDs to `model_router` (`test_audit_recoverable_usd_never_exceeds_total_spend`).
- **Non-Blocking Continuous Stream:** Offloaded `_continuous_loop` Neon DB writes via `asyncio.to_thread(...)` so `/api/audit` stays responsive mid-stream.
- **Preserved Breakers Under Global Bypass:** `Guardrails: Off` suspends enforcement without wiping `circuit_tripped` (`test_policy_roundtrip_never_clears_circuit_tripped`).

---

## Impact

Deterministic invariants (`blocked_429`, `saved_usd`, `savings_pct`) reproduce identically on every machine; wall-clock block latency scales with CPU (`~3.5–12 ms` typical across Linux CI / Windows dev hardware):

| Metric | Result | Evidence |
| :--- | :--- | :--- |
| Loop retries blocked (`429`) | **27 / 30** (after 3 allowed) | `MEASURED` |
| Unprotected -> Actual billed | **$0.0805 -> $0.0126 (84.3% saved)** | `MEASURED` |
| Inline block latency (hardware-dependent) | **~3.5–12 ms** (`11.56 ms` dev / `~3.6 ms` Linux) | `MEASURED` |
| Invariant & concurrency test suite | **10 / 10 passed** | `MEASURED` |

### v2 Additions & Deterministic Gate Evaluation

BurnBrake v2 adds **Virtual Keys (`bb_live_...`) + Fernet vault**, **Purpose-Bound `HTTP 403` blocking (`allowed_purpose`)**, **Groq provider & audit LLM support** (`GROQ_API_KEY` automatically routes LangGraph audits to `groq/llama-3.1-8b-instant` to avoid Gemini geo-blocks), **per-model pricing + automatic frontier fallback** on malformed JSON/tool calls, and **live cap-tied spend projections** (`/api/projections`).

Measured via `python tests/eval_gates.py` (deterministic offline path, no external API keys required; `1.16 ms` total runtime on dev machine):

| Gate | Cases | Key Metric | False-Positive Rate |
|---|---:|---|---|
| Purpose Guard (`OFF_SCOPE` / HTTP 403) | 20 | Precision 100.0% / Recall 100.0% | 0.0% (0/10) |
| Exact-Prompt Loop Breaker (`_PromptLoopCache` / HTTP 429) | 15 | Retry Catch Rate 100.0% | 0.0% |
| Frontier Fallback Validator (`_needs_frontier_fallback`) | 8 | Accuracy 100.0% | — |

### Reproduce Locally in 30 Seconds

```bash
cd backend
pip install -r requirements.txt pytest
pytest tests -v                             # expects: 17 passed, 2 skipped (real-Postgres runs in CI when TEST_DATABASE_URL is set)
python tests/eval_gates.py                  # deterministic gate precision/recall/FPR table
python tests/benchmark_proxy.py             # expects: blocked_429=27, savings_pct=84.3

cd ../frontend
npm test                                    # Vitest + RTL component tests (2 passed)
npm run test:e2e                            # Playwright Chromium E2E suite (1 passed)
```

---

## Future Roadmap

- **Streaming SSE Token Cutoff:** Abort chunked completions mid-stream on dynamic token cap breach.
- **Redis-Backed Distributed Reservation & RBAC:** Share in-flight reservations across multi-worker pods with Slack/PagerDuty alerts.
- **Local Endpoint Routing:** Support Ollama and vLLM downgrade targets.

---

## Third-Party Attribution & Disclosure

All core code, proxy logic, LangGraph audit agents, and UI were built during **Dec 1 – Dec 7, 2026**. Credits: FastAPI, Uvicorn, Pydantic, LiteLLM, LangGraph, `psycopg`, Neon PostgreSQL + `pgvector`, Google Gemini, React 18, Vite 5, Tailwind CSS 3, Recharts, `@xyflow/react`, `react-markdown`, `remark-gfm`, Fontsource Geist Sans/Mono, Shields.io.

---

## Team Information

- **Author:** **Pavan** (`pavan-pks`) — Zyrelyx Global AI Hackathon (Dec 2026) · **License:** [MIT](LICENSE)
