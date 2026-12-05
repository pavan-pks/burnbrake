# BurnBrake

<p>
  <img src="frontend/public/favicon.svg" alt="BurnBrake Severed Loop mark" width="44" height="44" />
</p>

## Tagline

**The Real-Time AI Spend Circuit Breaker — Existing observability tools are the X-ray; BurnBrake is the surgeon.**

Built for the **Zyrelyx Global AI Hackathon (Dec 1–7, 2026)**.

---

## Problem

Production AI agents do not fail gracefully. When an agent enters a semantic retry loop, sends bloated context windows, or defaults to frontier models (`gpt-4o`, `claude-3-5-sonnet`, `gemini-2.5-pro`) for trivial classification/formatting tasks, it can burn through API budgets in minutes — long before post-hoc observability dashboards or billing alerts notify an engineer.

---

## Solution

BurnBrake sits inline between your agents and upstream LLM providers (`POST /proxy/v1/chat/completions`) with a single `base_url` swap:

1. **Stops runaway loops in real time (~10.4 ms median block latency):** Uses `pgvector` cosine similarity (`> 0.92`) to detect `5-in-5m` semantic loops and trip `HTTP 429` before upstream dispatch.
2. **Enforces atomic pre-dispatch caps:** Reserves dollar budgets and RPM limits before calling `litellm.acompletion`, preventing concurrent bursts from overshooting caps.
3. **Provider-aware auto-downgrade:** Automatically routes low-complexity frontier requests to fast mini/flash tiers (`gpt-4o-mini`, `claude-3-5-haiku`, `gemini-3.5-flash-lite`).
4. **3-Stage LangGraph Cost Audit & Executive Report:** Quantifies loop waste and per-call model overspend without double-counting, generating an interactive React Flow topology, charts, and one-click remediation.

---

## Key Features

- **Real-Time LLM Proxy & Circuit Breaker (`POST /proxy/v1/chat/completions`):** Drop-in OpenAI-compatible gateway tracking tokens, counterfactual spend, and `pgvector` embeddings.
- **Live SSE Counterfactual Telemetry (`GET /api/stream`):** Streams allowed, downgraded, and `HTTP 429`-blocked calls in real time with `Guardrails: On / Off` mid-stream toggling.
- **3-Stage LangGraph Cost Audit (`POST /api/audit`):** Combines `redundancy_detector`, batched `model_router` complexity scoring, and `report_generator`.
- **8-Route Operator Console:** Unified SPA covering `Live monitor`, `Agents and budgets`, `Routing pipeline`, `Cost audit`, `Autopsy report`, `Tutorial`, `SDK and API docs`, and `Models and thesis`.

---

## Innovation

- **Inline Intervention vs. Passive Observability:** Acts on the hot path *before* tokens are billed rather than alerting after the invoice arrives.
- **Live Counterfactual Divergence:** Streams real-time SSE telemetry (`/api/stream`) plotting what raw unprotected frontier billing *would* have cost alongside actual enforced spend (`Net money saved`).
- **Mid-Stream Guardrails Toggle:** Operators can flip `Guardrails: Off -> On` live during traffic without restarting agents, while preserving persisted `circuit_tripped` state (`Bypassed (tripped)` when off).

---

## Architecture

BurnBrake separates hot-path inline enforcement (FastAPI + LiteLLM + Neon `pgvector`) from asynchronous diagnostic auditing (LangGraph) and real-time operator visualization (Vite 5 + React 18 + SSE).

### Architecture Diagram

End-to-end request lifecycle from agent SDKs through the four deterministic firewall gates to upstream dispatch and telemetry persistence:

```mermaid
flowchart LR
  A["AI Agents (OpenAI SDK / LangChain / TS / cURL)<br/>Header: X-Agent-ID"] --> B["BurnBrake Inline Proxy<br/>POST /proxy/v1/chat/completions"]
  B --> G1["1. Kill Switch<br/>(is_paused -> HTTP 429)"]
  G1 --> G2["2. Semantic Loop Breaker<br/>(pgvector cosine > 0.92, 5-in-5m -> 429)"]
  G2 --> G3["3. Pre-Dispatch Reservation<br/>(Dollar cap + RPM check)"]
  G3 --> G4["4. Complexity Auto-Downgrade<br/>(Frontier -> Mini / Flash)"]
  G4 --> L["LiteLLM Upstream Dispatch<br/>(Keys in memory only)"]
  B --> SSE["SSE Telemetry Stream<br/>GET /api/stream"]
  DB[("Neon PostgreSQL + pgvector")] <--> B
  DB <--> LG["3-Stage LangGraph Audit (POST /api/audit)<br/>redundancy_detector -> model_router -> report_generator"]
```

### Project Structure

```text
burnbrake/
├── backend/
│   ├── main.py                      # FastAPI routes, SSE stream, workbench & audit APIs
│   ├── proxy.py                     # 4-stage inline proxy engine & counterfactual pricing
│   ├── database.py                  # PostgreSQL + pgvector HNSW persistence
│   ├── embeddings.py                # gemini-embedding-001 (768-dim) helper
│   ├── victim_agent.py              # Sandbox simulation stream & deterministic workload
│   ├── graph.py                     # 3-stage LangGraph audit orchestration
│   ├── schema.sql                   # Postgres + pgvector DDL
│   ├── agents/
│   │   ├── schemas.py               # Pydantic schemas
│   │   ├── redundancy_detector.py   # Node 1: semantic loop & prompt bloat detection
│   │   ├── model_router.py          # Node 2: batched complexity scoring (1–10)
│   │   └── report_generator.py      # Node 3: executive Markdown Cost Autopsy Report
│   └── tests/
│       ├── test_invariants.py       # 7 core invariant tests (pytest)
│       └── benchmark_proxy.py       # Reproducible 50-request latency & savings benchmark
├── frontend/
│   └── src/
│       ├── App.tsx                  # 8-route Vite 5 + React 18 SPA
│       ├── components/              # AppShell, BurnBrakeLogo, Charts, NodeInspector, etc.
│       └── pages/
│           ├── Monitor.tsx          # /        Live monitor, counterfactual & call log
│           ├── Agents.tsx           # /agents  Onboarding, inline caps & breaker controls
│           ├── Routing.tsx          # /routing 4-stage gates & live CustomPromptBox
│           ├── Audit.tsx            # /audit   Fleet charts, React Flow & LangGraph audit
│           ├── Report.tsx           # /report  Executive KPIs, charts & SavingsCard export
│           ├── Tutorial.tsx         # /tutorial 5-minute interactive walkthrough
│           ├── Docs.tsx             # /docs    Python, TS, LangChain & cURL snippets
│           └── About.tsx            # /about   Thesis, 30-day estimator & defense models
├── docs/screenshots/                # Captured 1280x720 product screenshots
└── start.bat                        # Windows one-click setup, port cleanup & launcher
```

---

## Sponsor Technology

| Technology | Role in BurnBrake |
| :--- | :--- |
| **Google Gemini (`gemini-3.5-flash-lite`, `gemini-embedding-001`)** | Powers 768-dim semantic prompt embeddings for the loop breaker and batched complexity scoring (`1–10`) in the LangGraph `model_router`. |
| **Neon PostgreSQL + `pgvector`** | Stores `llm_calls` with HNSW vector similarity search (`cosine > 0.92`), `agent_policies`, and generated `reports`. |
| **LangGraph** | Orchestrates the 3-stage retrospective Cost Audit (`redundancy_detector -> model_router -> report_generator`) with stage-isolated error handling. |
| **LiteLLM** | Unified upstream passthrough and provider-aware model tier routing across OpenAI, Anthropic, and Google Gemini. |

---

## Setup Instructions

### Option A — Windows One-Click Launcher (`start.bat`)

```bat
start.bat
```

Automatically verifies Python/Node, bootstraps `backend\.env` and `backend\.venv`, installs frontend `node_modules` if missing, clears stale listeners on ports `8000` and `5173`, waits for both servers to respond `200`, and opens `http://localhost:5173`. (Use `start.bat --no-browser` for headless startup.)

### Option B — Manual Setup

1. **Database:** Run `backend/schema.sql` against your Neon PostgreSQL (`pgvector`) instance.
2. **Backend:**
   ```bash
   cd backend
   python -m venv .venv
   # Windows: .venv\Scripts\activate | macOS/Linux: source .venv/bin/activate
   pip install -r requirements.txt
   cp .env.example .env   # Add GEMINI_API_KEY and DATABASE_URL
   uvicorn main:app --reload --port 8000
   ```
3. **Frontend:**
   ```bash
   cd frontend
   npm install
   cp .env.local.example .env.local   # VITE_API_URL=http://localhost:8000
   npm run dev                        # http://localhost:5173
   ```

---

## Demo Instructions

> **Evidence distinction:** The **1 batch** / **Continuous demo** controls run a **SIMULATED** multi-agent workload (`victim_agent.py`) so evaluators can test loop breaking and counterfactual divergence without external API keys. Sending requests to `POST /proxy/v1/chat/completions` (from `/routing` or your own SDK) runs the **LIVE** proxy path with in-memory provider key forwarding.

1. Open **Live monitor** (`/`) and toggle **Guardrails: Off** in the top bar.
2. Click **Continuous demo (`1x`)** — watch `Total unprotected` and `Actual billed` climb together.
3. Flip **Guardrails: On** mid-stream — watch `HTTP 429` blocks and auto-downgrades stream live while `Counterfactual spend` diverges and `Net money saved` climbs.
4. Visit **Cost audit** (`/audit`), click an agent node in the topology canvas or click **Run autopsy**, and inspect `Waste breakdown`, `Call cost: frontier vs. downgraded`, and the findings tables.
5. Visit **Autopsy report** (`/report`) to review the Markdown brief, click **Apply fixes**, and export the `SavingsCard` SVG.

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

- **Preventing Double-Counting Across Audit Stages:** A call flagged as a semantic duplicate in `redundancy_detector` must not also be counted as `overspend_usd` in `model_router`. The LangGraph state passes excluded call IDs downstream so `grand_total_usd` never exceeds actual billed spend (verified by `test_audit_recoverable_usd_never_exceeds_total_spend`).
- **Async Event Loop Safety in FastAPI:** Long-running background stream loops (`asyncio.create_task`) must run directly on Uvicorn's active loop (`async def api_demo_stream_start`) rather than AnyIO threadpool workers.
- **Preserving Persisted Breakers Under Global Bypass:** Turning `Guardrails: Off` must bypass enforcement without silently wiping `circuit_tripped` in `agent_policies` (verified by `test_policy_roundtrip_never_clears_circuit_tripped`).

---

## Impact

Running the reproducible in-process benchmark (`backend\.venv\Scripts\python.exe backend\tests\benchmark_proxy.py`, FastAPI `TestClient` + `InMemoryFakeDB` + stubbed upstream provider over 50 requests: 30 loop retries + 20 auto-downgrade tasks):

| Metric | Measured Result | Evidence Type |
| :--- | :--- | :--- |
| Loop retries blocked (`HTTP 429`) | **27 / 30** (after 3 allowed) | `MEASURED` (`benchmark_proxy.py`) |
| Inline block latency (median / p95) | **10.39 ms / 11.26 ms** | `MEASURED` (`benchmark_proxy.py`) |
| Unprotected vs. Actual billed | **$0.0805 -> $0.0126** (**84.3% saved**) | `MEASURED` (`benchmark_proxy.py`) |
| Core invariant suite (`test_invariants.py`) | **7 / 7 passed** | `MEASURED` (`pytest`) |

---

## Future Roadmap

- **Streaming SSE Token-Metering Cutoff:** Abort chunked streaming responses mid-generation if output tokens breach dynamic per-task caps.
- **Multi-Tenant Organization Keys & RBAC:** Workspace-scoped operator keys and Slack/PagerDuty webhook alerts on tripped breakers.
- **Custom Embedding & Local Model Routing:** Support local Ollama/vLLM endpoints alongside OpenAI, Anthropic, and Gemini.

---

## Third-Party Attribution & Disclosure

All core application code, proxy enforcement logic, LangGraph audit nodes, UI components, and benchmarks were developed during the **Dec 1 – Dec 7, 2026** sprint window. Third-party frameworks, libraries, APIs, and fonts used:

- **Backend:** FastAPI, Uvicorn, Pydantic, LiteLLM, LangGraph, `psycopg` / PostgreSQL + `pgvector`, and Google Gemini (`gemini-3.5-flash-lite`, `gemini-embedding-001`).
- **Frontend:** React 18, React Router 6, TypeScript, Vite 5, Tailwind CSS 3, Recharts, React Flow (`@xyflow/react`), `react-markdown`, `remark-gfm`, and Geist Sans / Geist Mono (`@fontsource/geist-sans`, `@fontsource/geist-mono`).

---

## Team Information

- **Project:** BurnBrake — Built by **Pavan** (`pavan-pks`) for the **Zyrelyx Global AI Hackathon (Dec 2026)**.
- **License:** MIT — see [LICENSE](LICENSE).
