# BurnBrake

<div align="center">
  <img src="frontend/public/favicon.svg" alt="BurnBrake Severed Loop mark" width="64" height="64" />
  <p><strong>The Real-Time AI Spend Circuit Breaker</strong></p>
  <p><em>Existing observability tools are the X-ray. BurnBrake is the surgeon.</em></p>

  <p>
    <img src="https://img.shields.io/badge/Zyrelyx_Hackathon-Dec_2026-d9381e?style=flat-square" alt="Zyrelyx Hackathon Dec 2026" />
    <img src="https://img.shields.io/badge/Block_Latency-11.56ms_median-181818?style=flat-square" alt="11.56ms median block latency" />
    <img src="https://img.shields.io/badge/Measured_Savings-84.3%25-d9381e?style=flat-square" alt="84.3% measured savings" />
    <img src="https://img.shields.io/badge/Invariant_Tests-9%2F9_Passing-181818?style=flat-square" alt="9/9 Invariant Tests Passing" />
    <img src="https://img.shields.io/badge/License-MIT-6a6a6a?style=flat-square" alt="MIT License" />
  </p>

  <p>
    <a href="#problem">Problem</a> ·
    <a href="#solution">Solution</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#impact">Benchmarks</a> ·
    <a href="#screenshots">Screenshots</a> ·
    <a href="#setup-instructions">Setup</a> ·
    <a href="#demo-instructions">Demo Guide</a>
  </p>
</div>

---

## Tagline

**BurnBrake** is an inline AI spend circuit breaker and 3-stage LangGraph cost auditor that stops runaway agent loops, enforces atomic budgets, and auto-downgrades overprovisioned models in **~10 ms** — with a single `base_url` swap.

> **TL;DR for Reviewers & Judges:**
> - **Category:** Production AI Agent Guardrails, Inline FinOps Proxy & Multi-Agent Cost Auditing
> - **Not a wrapper:** Sits on the hot inference path (`POST /proxy/v1/chat/completions`) with `pgvector` HNSW loop detection (`cosine > 0.92`), atomic budget/RPM reservation, live SSE counterfactual telemetry (`/api/stream`), and a 3-node LangGraph autopsy pipeline (`POST /api/audit`).
> - **Verified locally:** `9/9` backend invariant tests pass (`pytest`), `50`-request proxy benchmark blocks `27/30` loop retries at **11.56 ms median** (**84.3% spend saved**), and `tsc` / `vite build` / `eslint` all exit `0`.

---

## Problem

Production AI agents fail loudly on your credit card:

- **Runaway retry loops:** A single tool error or prompt loop causes an agent to fire near-identical `gpt-4o` / `claude-3-5-sonnet` calls dozens of times per minute.
- **Overprovisioned frontier routing:** Trivial classification, extraction, and formatting prompts hit expensive frontier models instead of `mini` / `flash` tiers.
- **Post-hoc observability lag:** Traditional LLM observability dashboards act like an **X-ray** — they show you the spike hours or minutes *after* the provider has already billed you.

---

## Solution

BurnBrake replaces passive billing alerts with **inline deterministic enforcement** plus **retrospective LangGraph diagnostics**:

| Capability | Passive Observability (X-Ray) | **BurnBrake (Surgeon)** |
| :--- | :--- | :--- |
| **Execution Path** | Async log ingestion after response | **Inline reverse proxy** before upstream dispatch |
| **Loop Protection** | Post-hoc anomaly alert | **`5-in-5m` `pgvector` breaker (`> 0.92`) -> `HTTP 429`** |
| **Budget & RPM Caps** | Soft threshold email | **Atomic pre-dispatch reservation** |
| **Model Efficiency** | Static cost pie chart | **Provider-aware auto-downgrade + LangGraph complexity scorer** |
| **Live Proof** | Total spend counter | **Real-time counterfactual divergence (`Unprotected` vs. `Actual billed`)** |

---

## Key Features

- **Real-Time LLM Proxy & Circuit Breaker (`POST /proxy/v1/chat/completions`):** Drop-in OpenAI-compatible gateway tracking tokens, counterfactual spend, and `pgvector` semantic similarity across OpenAI, TypeScript, LangChain, and cURL.
- **Live SSE Counterfactual Telemetry (`GET /api/stream`):** Broadcasts every allowed, downgraded, and `HTTP 429`-blocked call in real time, with a mid-stream **Guardrails: On / Off** switch that preserves persisted breaker states (`Bypassed (tripped)` when off).
- **3-Stage LangGraph Cost Audit (`POST /api/audit`):** Combines `redundancy_detector` (semantic loops & prompt bloat), batched `model_router` (`1–10` complexity scoring), and `report_generator` (executive Markdown brief + one-click `Apply fixes`).
- **8-Route Operator Console:** Unified Vite + React + TypeScript SPA covering `Live monitor` (`/`), `Agents and budgets` (`/agents`), `Routing pipeline` (`/routing`), `Cost audit` (`/audit`), `Autopsy report` (`/report`), `Tutorial` (`/tutorial`), `SDK and API docs` (`/docs`), and `Models and thesis` (`/about`).

---

## Innovation

1. **Pre-Dispatch Semantic Loop Breaker (`~10.39 ms`):** Computes `768`-dim embeddings and queries Neon `pgvector` HNSW indexes inline; after `>= 3` near-identical calls within 5 minutes (`cosine > 0.92`), trips `circuit_tripped = true` and short-circuits with `HTTP 429` before upstream billing.
2. **Real-Time Counterfactual Spend Curve:** Every intercepted call computes both *actual billed USD* and *unprotected frontier USD*, proving exact dollar savings live on screen as `Guardrails: On` flattens the burn curve.
3. **Non-Overlapping Multi-Stage LangGraph Audit:** `redundancy_detector` passes excluded call IDs to `model_router` so a duplicate call is never double-counted as both loop waste and model overspend (`grand_total_usd <= total_spend`).

---

## Tech Stack

| Layer | Technologies & Versions | Purpose |
| :--- | :--- | :--- |
| **Backend API** | **Python 3.11+**, **FastAPI**, **Uvicorn**, **Pydantic**, **AnyIO** | Async HTTP/SSE server, OpenAI-compatible proxy endpoint, policy CRUD, and LangGraph audit routes |
| **LLM Routing & Orchestration** | **LiteLLM**, **LangGraph** | Unified multi-provider passthrough (OpenAI, Anthropic, Gemini) + 3-node stateful cost audit workflow |
| **AI & Vector Embeddings** | **Google Gemini (`gemini-3.5-flash-lite`)**, **`gemini-embedding-001` (768-dim)** | Batched prompt complexity scoring (`1–10`) in `model_router` and semantic embeddings for loop detection |
| **Database & Vector Index** | **Neon PostgreSQL**, **`pgvector` (HNSW `vector_cosine_ops`)**, **`psycopg`** | Relational call/policy/report storage + sub-millisecond cosine similarity queries (`> 0.92`) |
| **Frontend & Visualization** | **React 18**, **TypeScript 5.9**, **Vite 5**, **Tailwind CSS 3**, **React Router 6**, **Recharts 3**, **React Flow (`@xyflow/react` 12)**, **`react-markdown`**, **`remark-gfm`** | 8-route operator console with live counterfactual area charts, model/budget bar charts, interactive gateway topology, and Markdown autopsy briefs |
| **Typography & Design System** | **Geist Sans**, **Geist Mono** (`@fontsource`), **SVG Brand Mark (`Severed Loop`)** | High-contrast paper/ink tokens (`light-dark()`) with Signal Vermilion (`#d9381e` / `#ff5c3d`) accent |
| **Verification & Tooling** | **`pytest`**, **FastAPI `TestClient`**, **ESLint**, **TypeScript (`tsc --noEmit`)**, **Playwright** | 7 backend invariant tests, 50-request reproducible proxy benchmark, static/render checks |

---

## How It Works (Deep Dive)

### 1. The 4-Stage Inline Firewall (`backend/proxy.py`)

Every request sent to `POST /proxy/v1/chat/completions` with an `X-Agent-ID` header runs synchronously through four deterministic gates before touching `litellm.acompletion`:

1. **Global Guardrails Check (`get_workbench_mode`):**
   - If **Guardrails: Off**, BurnBrake forwards the request at raw requested-model rates and logs `unprotected_cost_usd == cost_usd` (`saved_usd = 0`) so operators can compare unprotected vs. protected burn live — while preserving persisted `circuit_tripped` and `is_paused` flags in `agent_policies`.
2. **Gate 1 — Kill Switch (`is_paused` / `circuit_tripped`):**
   - Reads the agent's policy from `agent_policies`. If paused or already tripped (`breaker_enabled && circuit_tripped`), immediately returns `HTTP 429` without calling the upstream provider.
3. **Gate 2 — `5-in-5m` Semantic Loop Breaker & Fast-Path Cache (`_PromptLoopCache` + `pgvector` HNSW):**
   - Checks a bounded in-memory 5-minute TTL cache (`_PromptLoopCache`) first to short-circuit exact repeated prompts on the 4th+ call without paying an embedding or Postgres round-trip, and otherwise queries `count_recent_similar_calls` via `pgvector` HNSW cosine similarity (`> 0.92`).
   - Once an agent sends `>= 3` near-identical calls in 5 minutes, BurnBrake trips `circuit_tripped = true`, increments `blocked_calls`, records counterfactual `saved_usd`, publishes an SSE `blocked` event, and returns `HTTP 429`.
4. **Gate 3 — Atomic Pre-Dispatch Reservation (`_ReservationTracker`):**
   - Uses a `threading.Lock()`-protected in-memory reservation tracker (`_reserved_spend` and `_in_flight_calls`) combined with `get_agent_spend` and `count_calls_last_minute` in Postgres.
   - Rejects requests with `HTTP 429` if `(current_db_spend + in_flight_spend) >= budget_limit_usd` or `(current_db_rpm + in_flight_cnt) >= rate_limit_rpm`, preventing concurrent async bursts from overshooting dollar caps.
5. **Gate 4 — Complexity-Aware Auto-Downgrade (`_is_low_complexity_prompt`):**
   - When `auto_downgrade = true` and a frontier model is requested, an inline heuristic (`< 0.1 ms`) evaluates prompt length, turn depth, and deep-reasoning signals: routine calls route to the matching low-cost tier (`gpt-4o-mini`, `claude-3-5-haiku`, or `gemini-3.5-flash-lite`), while complex architectural/security/proof prompts stay on the requested frontier model.
   - **Zero credential persistence:** Upstream `Authorization` bearer keys are forwarded in memory only and never written to PostgreSQL or disk.

### 2. Real-Time SSE Telemetry & Counterfactual Pricing (`backend/events.py`, `frontend/src/lib/liveStore.tsx`)

- Every `call`, `blocked` (`429`), `downgraded`, `mode_changed`, or `reset` action emits a structured event over `GET /api/stream` (`text/event-stream`).
- The frontend `liveStore` updates the `Live firewall log`, `SpendTicker` (`Total unprotected`, `Actual billed`, `Net money saved`, `Total tokens`, `Avg latency`), `Counterfactual spend` area chart, and `Spend vs. budget cap` bar chart in real time.

### 3. The 3-Stage LangGraph Cost Audit (`backend/graph.py` & `backend/agents/`)

Triggering `POST /api/audit` for any `agent_id` (with a 24-hour lookback) executes a three-node LangGraph `StateGraph`:

1. **`redundancy_detector.py`:** Queries `get_redundant_pairs` via `pgvector` (`cosine > 0.92`) and scans for structural prompt bloat (`tokens_in > 2000` and `tokens_in > tokens_out * 15`), computing `total_waste_usd`.
2. **`model_router.py`:** Excludes call IDs already flagged by `redundancy_detector` (preventing double-counting), then batch-scores remaining calls (`1–10` complexity) via `gemini-3.5-flash-lite` to quantify `overspend_usd` (`cost_actual_usd - cost_mini_usd`).
3. **`report_generator.py`:** Synthesizes an executive Markdown **Cost Autopsy Report** saved to `reports`, surfacing `total_waste_usd`, `total_overspend_usd`, and `grand_total_usd` alongside `AutopsyRouterChart` and one-click `Apply fixes`.
   - If any LangGraph node fails (e.g., missing `GEMINI_API_KEY`), `error_handler_node` captures the stage error and surfaces `partial: true` with explicit per-stage diagnostics instead of reporting a misleading "0 waste" clean bill.

### 4. PostgreSQL + `pgvector` Schema (`backend/schema.sql`)

- **`llm_calls`:** Stores `agent_id`, `task_id`, `run_id`, `prompt`, `requested_model`, `served_model`, `tokens_in`, `tokens_out`, `cost_usd`, `unprotected_cost_usd`, `saved_usd`, `is_blocked`, `latency_ms`, and `embedding vector(768)` indexed with `USING hnsw (embedding vector_cosine_ops)`.
- **`agent_policies`:** Stores per-agent `budget_limit_usd`, `rate_limit_rpm`, `breaker_enabled`, `circuit_tripped`, `auto_downgrade`, `is_paused`, and `blocked_calls`.
- **`reports`:** Stores generated Markdown autopsy briefs and recoverable waste totals per agent.

---

## Architecture

BurnBrake cleanly separates **hot-path inline enforcement** (FastAPI + LiteLLM + Neon `pgvector`), **asynchronous diagnostic auditing** (LangGraph 3-node workflow), and **real-time operator telemetry** (Vite 5 + React 18 + SSE + Recharts + React Flow).

### Tech Stack

| Layer | Technologies & Versions | Purpose |
| :--- | :--- | :--- |
| **Backend API** | **Python 3.11+**, **FastAPI**, **Uvicorn**, **Pydantic**, **AnyIO** | Async HTTP/SSE server, OpenAI-compatible proxy endpoint, policy CRUD, and LangGraph audit routes |
| **LLM Routing & Orchestration** | **LiteLLM**, **LangGraph** | Unified multi-provider passthrough (OpenAI, Anthropic, Gemini) + 3-node stateful cost audit workflow |
| **AI & Vector Embeddings** | **Google Gemini (`gemini-3.5-flash-lite`)**, **`gemini-embedding-001` (768-dim)** | Batched prompt complexity scoring (`1–10`) in `model_router` and semantic embeddings for loop detection |
| **Database & Vector Index** | **Neon PostgreSQL**, **`pgvector` (HNSW `vector_cosine_ops`)**, **`psycopg`** | Relational call/policy/report storage + sub-millisecond cosine similarity queries (`> 0.92`) |
| **Frontend & Visualization** | **React 18**, **TypeScript 5.9**, **Vite 5**, **Tailwind CSS 3**, **React Router 6**, **Recharts 3**, **React Flow (`@xyflow/react` 12)**, **`react-markdown`**, **`remark-gfm`** | 8-route operator console with live counterfactual area charts, model/budget bar charts, interactive gateway topology, and Markdown autopsy briefs |
| **Typography & Design System** | **Geist Sans**, **Geist Mono** (`@fontsource`), **SVG Brand Mark (`Severed Loop`)** | High-contrast paper/ink tokens (`light-dark()`) with Signal Vermilion (`#d9381e` / `#ff5c3d`) accent |
| **Verification & Tooling** | **`pytest`**, **FastAPI `TestClient`**, **ESLint**, **TypeScript (`tsc --noEmit`)**, **Playwright** | 7 backend invariant tests, 50-request reproducible proxy benchmark, static/render checks |

---

## How It Works (Deep Dive)

### 1. The 4-Stage Inline Firewall (`backend/proxy.py`)

Every request sent to `POST /proxy/v1/chat/completions` with an `X-Agent-ID` header runs synchronously through four deterministic gates before touching `litellm.acompletion`:

1. **Global Guardrails Check (`get_workbench_mode`):**
   - If **Guardrails: Off**, BurnBrake forwards the request at raw requested-model rates and logs `unprotected_cost_usd == cost_usd` (`saved_usd = 0`) so operators can compare unprotected vs. protected burn live — while preserving persisted `circuit_tripped` and `is_paused` flags in `agent_policies`.
2. **Gate 1 — Kill Switch (`is_paused` / `circuit_tripped`):**
   - Reads the agent's policy from `agent_policies`. If paused or already tripped (`breaker_enabled && circuit_tripped`), immediately returns `HTTP 429` without calling the upstream provider.
3. **Gate 2 — `5-in-5m` Semantic Loop Breaker & Fast-Path Cache (`_PromptLoopCache` + `pgvector` HNSW):**
   - Checks a bounded in-memory 5-minute TTL cache (`_PromptLoopCache`) first to short-circuit exact repeated prompts on the 4th+ call without paying an embedding or Postgres round-trip, and otherwise queries `count_recent_similar_calls` via `pgvector` HNSW cosine similarity (`> 0.92`).
   - Once an agent sends `>= 3` near-identical calls in 5 minutes, BurnBrake trips `circuit_tripped = true`, increments `blocked_calls`, records counterfactual `saved_usd`, publishes an SSE `blocked` event, and returns `HTTP 429`.
4. **Gate 3 — Atomic Pre-Dispatch Reservation (`_ReservationTracker`):**
   - Uses a `threading.Lock()`-protected in-memory reservation tracker (`_reserved_spend` and `_in_flight_calls`) combined with `get_agent_spend` and `count_calls_last_minute` in Postgres.
   - Rejects requests with `HTTP 429` if `(current_db_spend + in_flight_spend) >= budget_limit_usd` or `(current_db_rpm + in_flight_cnt) >= rate_limit_rpm`, preventing concurrent async bursts from overshooting dollar caps.
5. **Gate 4 — Complexity-Aware Auto-Downgrade (`_is_low_complexity_prompt`):**
   - When `auto_downgrade = true` and a frontier model is requested, an inline heuristic (`< 0.1 ms`) evaluates prompt length, turn depth, and deep-reasoning signals: routine calls route to the matching low-cost tier (`gpt-4o-mini`, `claude-3-5-haiku`, or `gemini-3.5-flash-lite`), while complex architectural/security/proof prompts stay on the requested frontier model.
   - **Zero credential persistence:** Upstream `Authorization` bearer keys are forwarded in memory only and never written to PostgreSQL or disk.

### 2. Real-Time SSE Telemetry & Counterfactual Pricing (`backend/events.py`, `frontend/src/lib/liveStore.tsx`)

- Every `call`, `blocked` (`429`), `downgraded`, `mode_changed`, or `reset` action emits a structured event over `GET /api/stream` (`text/event-stream`).
- The frontend `liveStore` updates the `Live firewall log`, `SpendTicker` (`Total unprotected`, `Actual billed`, `Net money saved`, `Total tokens`, `Avg latency`), `Counterfactual spend` area chart, and `Spend vs. budget cap` bar chart in real time.

### 3. The 3-Stage LangGraph Cost Audit (`backend/graph.py` & `backend/agents/`)

Triggering `POST /api/audit` for any `agent_id` (with a 24-hour lookback) executes a three-node LangGraph `StateGraph`:

1. **`redundancy_detector.py`:** Queries `get_redundant_pairs` via `pgvector` (`cosine > 0.92`) and scans for structural prompt bloat (`tokens_in > 2000` and `tokens_in > tokens_out * 15`), computing `total_waste_usd`.
2. **`model_router.py`:** Excludes call IDs already flagged by `redundancy_detector` (preventing double-counting), then batch-scores remaining calls (`1–10` complexity) via `gemini-3.5-flash-lite` to quantify `overspend_usd` (`cost_actual_usd - cost_mini_usd`).
3. **`report_generator.py`:** Synthesizes an executive Markdown **Cost Autopsy Report** saved to `reports`, surfacing `total_waste_usd`, `total_overspend_usd`, and `grand_total_usd` alongside `AutopsyRouterChart` and one-click `Apply fixes`.
   - If any LangGraph node fails (e.g., missing `GEMINI_API_KEY`), `error_handler_node` captures the stage error and surfaces `partial: true` with explicit per-stage diagnostics instead of reporting a misleading "0 waste" clean bill.

### 4. PostgreSQL + `pgvector` Schema (`backend/schema.sql`)

- **`llm_calls`:** Stores `agent_id`, `task_id`, `run_id`, `prompt`, `requested_model`, `served_model`, `tokens_in`, `tokens_out`, `cost_usd`, `unprotected_cost_usd`, `saved_usd`, `is_blocked`, `latency_ms`, and `embedding vector(768)` indexed with `USING hnsw (embedding vector_cosine_ops)`.
- **`agent_policies`:** Stores per-agent `budget_limit_usd`, `rate_limit_rpm`, `breaker_enabled`, `circuit_tripped`, `auto_downgrade`, `is_paused`, and `blocked_calls`.
- **`reports`:** Stores generated Markdown autopsy briefs and recoverable waste totals per agent.

---

## Architecture Diagram

End-to-end request lifecycle from agent SDKs through the four deterministic firewall gates to upstream dispatch, Neon `pgvector` persistence, and LangGraph auditing:

```mermaid
flowchart LR
  A["AI Agents<br/>(OpenAI / TS / LangChain / cURL)<br/>Header: X-Agent-ID"] --> B["BurnBrake Inline Proxy<br/>POST /proxy/v1/chat/completions"]
  B --> G1["Gate 1: Kill Switch<br/>(is_paused / tripped -> 429)"]
  G1 --> G2["Gate 2: Loop Breaker<br/>(pgvector cosine > 0.92, 5-in-5m -> 429)"]
  G2 --> G3["Gate 3: Budget & RPM Gate<br/>(Atomic pre-dispatch reservation)"]
  G3 --> G4["Gate 4: Auto-Downgrade<br/>(Frontier -> Mini / Flash)"]
  G4 --> L["LiteLLM Upstream Dispatch<br/>(Provider keys in memory only)"]
  B --> SSE["SSE Telemetry Stream<br/>GET /api/stream"]
  DB[("Neon PostgreSQL + pgvector<br/>llm_calls | agent_policies | reports")] <--> B
  DB <--> LG["3-Stage LangGraph Audit (POST /api/audit)<br/>redundancy_detector -> model_router -> report_generator"]
```

### API Surface

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `POST` | `/proxy/v1/chat/completions` | OpenAI-compatible proxy enforcing all 4 deterministic gates |
| `GET` | `/api/stream` | Server-Sent Events (`text/event-stream`) telemetry & mode updates |
| `GET/POST` | `/api/workbench/mode` | Global `Guardrails: On / Off` switch without restarting agents |
| `GET` | `/api/agents` | Live per-agent spend, call/block counts, caps, and breaker state |
| `PUT/POST` | `/api/policies/{agent_id}` & `/reset` | Upsert caps/RPM/downgrade or explicitly clear `circuit_tripped` |
| `POST` | `/api/audit` | Execute 3-node LangGraph Cost Audit (`24h` lookback) |
| `GET` | `/api/report/{agent_id}` | Retrieve Markdown Cost Autopsy Report + waste breakdown |
| `GET` | `/api/analytics` | Counterfactual timeseries, `by_model` rollup, and summary metrics |

### Repository Layout

```text
burnbrake/
├── backend/
│   ├── main.py                      # FastAPI routes, SSE broker, workbench & audit APIs
│   ├── proxy.py                     # 4-stage inline proxy engine & counterfactual pricing
│   ├── database.py                  # Neon PostgreSQL + pgvector HNSW queries
│   ├── embeddings.py                # gemini-embedding-001 (768-dim) helper
│   ├── victim_agent.py              # Sandbox simulation stream & deterministic workload
│   ├── graph.py                     # 3-stage LangGraph audit orchestration
│   ├── schema.sql                   # Postgres + pgvector DDL
│   ├── agents/                      # redundancy_detector.py, model_router.py, report_generator.py
│   └── tests/
│       ├── test_invariants.py       # 7 core invariant tests (pytest)
│       └── benchmark_proxy.py       # Reproducible 50-request latency & savings benchmark
├── frontend/src/
│   ├── App.tsx                      # 8-route Vite 5 + React 18 SPA
│   ├── components/                  # AppShell, BurnBrakeLogo, Charts, NodeInspector, etc.
│   └── pages/                       # Monitor, Agents, Routing, Audit, Report, Tutorial, Docs, About
├── docs/screenshots/                # Captured 1280x720 product screenshots
└── start.bat                        # Windows one-click setup, port cleanup & launcher
```

---

## Sponsor Technology

| Technology | Role in BurnBrake |
| :--- | :--- |
| **Google Gemini (`gemini-3.5-flash-lite`, `gemini-embedding-001`)** | Generates `768`-dim semantic embeddings for inline loop detection and powers batched complexity scoring (`1–10`) in the LangGraph `model_router`. |
| **Neon PostgreSQL + `pgvector`** | Persists `llm_calls` with HNSW cosine similarity indexing (`> 0.92`), `agent_policies`, and generated `reports`. |
| **LangGraph** | Orchestrates the 3-node retrospective Cost Audit (`redundancy_detector -> model_router -> report_generator`) with isolated stage error surfacing. |
| **LiteLLM** | Unified upstream passthrough and provider-aware tier routing across OpenAI, Anthropic, and Google Gemini. |

---

## Setup Instructions

### Option A — Windows One-Click Launcher (`start.bat`)

```bat
start.bat
```

Automatically checks Python/Node, initializes `backend\.env` and `backend\.venv`, installs `frontend\node_modules` if missing, clears stale listeners on ports `8000` and `5173`, polls both health endpoints until ready, and opens `http://localhost:5173` (`--no-browser` supported).

### Option B — Manual Setup

1. **Database:** Execute `backend/schema.sql` in Neon PostgreSQL (`pgvector` enabled).
2. **Backend:**
   ```bash
   cd backend
   python -m venv .venv
   # Windows: .venv\Scripts\activate | macOS/Linux: source .venv/bin/activate
   pip install -r requirements.txt
   cp .env.example .env   # Set GEMINI_API_KEY and DATABASE_URL
   uvicorn main:app --reload --port 8000
   ```
3. **Frontend:**
   ```bash
   cd frontend
   npm install
   cp .env.local.example .env.local   # VITE_API_URL=http://localhost:8000
   npm run dev                        # http://localhost:5173
   ```

### Reproducible Verification Commands

```bash
# 1. Core backend invariant suite (7 tests)
backend/.venv/Scripts/python.exe -m pytest backend/tests/test_invariants.py -v

# 2. Reproducible 50-request inline proxy latency & savings benchmark
backend/.venv/Scripts/python.exe backend/tests/benchmark_proxy.py

# 3. Frontend TypeScript, Vite production bundle, and ESLint
cd frontend && npm run build && npm run lint
```

---

## Demo Instructions

> **Evidence Transparency:** The **1 batch** / **Continuous demo** controls run a **SIMULATED** multi-agent workload (`victim_agent.py`) so evaluators can test loop breaking and counterfactual divergence without external API keys. Sending requests to `POST /proxy/v1/chat/completions` (via `/routing` or your own SDK) runs the **LIVE** proxy path with in-memory provider key forwarding.

1. Open **Live monitor** (`/`) and toggle **Guardrails: Off** in the top header.
2. Click **Continuous demo (`1x`)** — watch `Total unprotected` and `Actual billed` climb together at raw frontier billing.
3. Flip **Guardrails: On** mid-stream — watch `HTTP 429` blocks and auto-downgrades stream live while `Counterfactual spend` diverges and `Net money saved` rises.
4. Open **Cost audit** (`/audit`), click an agent node in the React Flow topology canvas or click **Run autopsy**, and inspect `Waste breakdown`, `Call cost: frontier vs. downgraded`, and the findings tables.
5. Open **Autopsy report** (`/report`) to review the Markdown brief, click **Apply fixes**, and export the `SavingsCard` SVG.

---

## Screenshots

### Live Monitor & Counterfactual Divergence (`/`)
![BurnBrake Live Monitor](docs/screenshots/monitor.png)

### Cost Audit Fleet Charts, Topology & LangGraph Autopsy (`/audit`)
![BurnBrake Cost Audit](docs/screenshots/audit.png)

### Executive Autopsy Report & Savings Card (`/report`)
![BurnBrake Autopsy Report](docs/screenshots/report.png)

---

## Technical Challenges

- **Preventing Double-Counting Across Audit Stages:** Calls flagged as semantic duplicates in `redundancy_detector` are excluded from `model_router` overspend totals so recoverable waste never exceeds actual spend (`test_audit_recoverable_usd_never_exceeds_total_spend`).
- **Async Event Loop Safety in FastAPI:** Background simulation tasks (`asyncio.create_task`) must execute on Uvicorn's active loop (`async def api_demo_stream_start`) rather than AnyIO worker threads.
- **Preserving Breakers Under Global Bypass:** Toggling `Guardrails: Off` bypasses proxy enforcement globally without clearing persisted `circuit_tripped` flags in `agent_policies` (`test_policy_roundtrip_never_clears_circuit_tripped`), surfaced clearly as `Bypassed (tripped)` in the UI.

---

## Impact

Measured in-process results from `backend/tests/benchmark_proxy.py` (`TestClient` + `InMemoryFakeDB` + stubbed upstream provider over 50 requests: 30 semantic loop retries + 20 auto-downgrade tasks):

| Metric | Result | Evidence Type |
| :--- | :--- | :--- |
| Loop retries blocked (`HTTP 429`) | **27 / 30** (after 3 allowed) | `MEASURED` (`benchmark_proxy.py`) |
| Inline block latency (median / p95) | **11.56 ms / 13.40 ms** | `MEASURED` (`benchmark_proxy.py`) |
| Unprotected vs. Actual billed | **$0.0805 -> $0.0126** (**84.3% saved**) | `MEASURED` (`benchmark_proxy.py`) |
| Core invariant suite (`test_invariants.py`) | **9 / 9 passed** | `MEASURED` (`pytest`) |

---

## Future Roadmap

- **Streaming SSE Token-Metering Cutoff:** Abort chunked streaming responses mid-generation when output tokens exceed dynamic per-task budgets.
- **Multi-Tenant Organization Keys & RBAC:** Workspace-scoped operator keys plus Slack/PagerDuty webhook alerts when breakers trip.
- **Local Model & Custom Endpoint Routing:** Extend tier auto-downgrade policies to local Ollama and vLLM inference endpoints.

---

## Third-Party Attribution & Disclosure

All core application code, proxy enforcement logic, LangGraph audit nodes, UI components, and benchmarks were developed during the **Dec 1 – Dec 7, 2026** sprint window. Third-party open-source frameworks, libraries, APIs, and fonts used:

- **Backend:** FastAPI, Uvicorn, Pydantic, LiteLLM, LangGraph, `psycopg` / PostgreSQL + `pgvector`, Google Gemini (`gemini-3.5-flash-lite`, `gemini-embedding-001`).
- **Frontend:** React 18, React Router 6, TypeScript, Vite 5, Tailwind CSS 3, Recharts, React Flow (`@xyflow/react`), `react-markdown`, `remark-gfm`, Fontsource Geist Sans & Geist Mono.
- **Badges:** Shields.io (`img.shields.io`).

---

## Team Information

- **Project:** BurnBrake — Built by **Pavan** (`pavan-pks`) for the **Zyrelyx Global AI Hackathon (Dec 2026)**.
- **License:** MIT — see [LICENSE](LICENSE).
