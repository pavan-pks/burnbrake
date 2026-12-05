# BurnBrake

> **The AI Spend Circuit Breaker — Diagnose & Stop Runaway Agent Costs**

BurnBrake is an active AI spend circuit breaker that sits between your AI applications and LLM providers. While observability tools act as an **X-ray** (showing what you spent after the bill arrives), BurnBrake acts as the **surgeon**—diagnosing wasted spend in real time (runaway loops, structural prompt bloat, oversized models) and automatically blocking or downgrading wasteful calls.

Built for the **Zyrelyx Global AI Hackathon (Dec 2026)**.

---

## Key Features

- **Real-Time LLM Proxy & Circuit Breaker (`POST /proxy/v1/chat/completions`)**: OpenAI-compatible drop-in proxy that tracks token usage, simulated enterprise cost, and semantic embeddings, automatically tripping a circuit breaker when an agent enters a runaway loop (`>= 3` identical calls within 5 minutes).
- **3-Step LangGraph Cost Audit (`POST /api/audit`)**:
  1. **Redundancy Detector**: Identifies semantic duplicate calls (`cosine similarity > 0.92` via `pgvector`) and structural prompt bloat (`tokens_in > 2000` and `tokens_in > tokens_out * 15`).
  2. **Model Router**: Batch-scores prompt complexity (1–10) using `gemini-3.5-flash-lite` to flag overprovisioned expensive model calls on trivial tasks.
  3. **Report Generator**: Produces a CFO-ready Markdown **Cost Autopsy Report** with recoverable waste estimates.
- **One-Click Policy Enforcement (`POST /api/policies/{agent_id}/apply`)**: Enables automatic model downgrade to a cost-efficient tier and resets tripped circuit breakers.
- **Interactive Demo Sandbox**: Includes a **Simulate Wasteful Agents** trigger (`research-bot` & `summary-bot`) and a **Custom Prompt Tester** so anyone can test live interception and circuit-breaking without external API keys.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Backend** | Python 3.11+, FastAPI, Uvicorn, LiteLLM, LangGraph, Pydantic |
| **AI & Embeddings** | Google Gemini (`gemini-3.5-flash-lite` for inference, `gemini-embedding-001` at 768 dims) |
| **Database** | Neon PostgreSQL + `pgvector` (HNSW cosine index) |
| **Frontend** | Vite 5 + React 18 (SPA, React Router 6), TypeScript, Tailwind CSS, React Flow (`@xyflow/react`), Recharts, `react-markdown` |
| **Deployment** | Render (Backend API), Vercel (Frontend Dashboard), Neon (Database) |

---

## Project Structure & Ownership

```text
burnbrake/
├── backend/                        # Python FastAPI + LangGraph backend
│   ├── requirements.txt
│   ├── .env.example
│   ├── schema.sql                  # PostgreSQL + pgvector schema
│   ├── database.py                 # Neon Postgres read/write helpers
│   ├── embeddings.py               # gemini-embedding-001 (768-dim)
│   ├── proxy.py                    # LLM proxy + circuit breaker + auto-downgrade
│   ├── graph.py                    # 3-step LangGraph audit workflow
│   ├── victim_agent.py             # Simulated ResearchBot & SummaryBot
│   ├── main.py                     # FastAPI app & REST routes
│   └── agents/
│       ├── __init__.py
│       ├── schemas.py              # Pydantic models & state
│       ├── redundancy_detector.py  # Step 1: Loop & prompt bloat detection
│       ├── model_router.py         # Step 2: Batched complexity scoring
│       └── report_generator.py     # Step 3: Markdown Cost Autopsy Report
│
├── frontend/                       # Vite 5 + React 18 SPA
│   ├── package.json
│   ├── index.html                  # SPA shell + blocking theme script
│   ├── vite.config.ts
│   ├── .env.local.example
│   └── src/
│       ├── main.tsx                # createRoot + BrowserRouter
│       ├── App.tsx                 # routes: / , /audit , /report
│       ├── lib/
│       │   └── api.ts              # Typed backend API client
│       ├── components/
│       │   ├── Navbar.tsx
│       │   ├── SpendTicker.tsx
│       │   ├── CallLogTable.tsx
│       │   ├── CustomPromptBox.tsx
│       │   ├── AgentGraph.tsx
│       │   └── WasteChart.tsx
│       └── pages/
│           ├── Monitor.tsx         # Live Monitor + Custom Prompt Tester
│           ├── Audit.tsx           # Gateway Canvas + Node Inspector
│           └── Report.tsx          # Autopsy Report
│       ├── audit/
│       │   └── page.tsx            # Audit Lab + Visual Graph + Flags
│       └── report/
│           └── page.tsx            # Cost Autopsy Report + Apply Fixes
│
├── .gitignore
├── LICENSE
└── README.md
```

---

## Local Development Setup

### 1. Prerequisites

- **Python 3.11+**
- **Node.js 18+**
- **Google AI Studio API Key** (`GEMINI_API_KEY`)
- **Neon PostgreSQL Database** with `pgvector` enabled (`DATABASE_URL`)

### 2. Database Setup

Run `backend/schema.sql` in your Neon SQL Editor to create the `vector` extension and the `llm_calls`, `agent_policies`, and `reports` tables.

### 3. Backend Setup

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate | macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# Fill in GEMINI_API_KEY and DATABASE_URL in .env
uvicorn main:app --reload --port 8000
```

### 4. Frontend Setup

```bash
cd frontend
npm install
cp .env.local.example .env.local
# Ensure VITE_API_URL=http://localhost:8000
npm run dev          # http://localhost:3000
npm run build        # tsc --noEmit + vite build -> dist/
npm run preview      # serve dist/ on :3000
```

### 5. Running a demo (no API keys needed for the UI)

The dashboard needs **no LLM key to render** — it reads telemetry that is
already in Postgres. Two things do need a key, and the UI says so rather than
failing silently:

- `POST /proxy/v1/chat/completions` makes a real Gemini call.
- `POST /api/audit` runs the LangGraph pipeline, whose router stage calls Gemini.

To replay the scripted scenario, click **Simulate Traffic** on the Monitor with
a replay speed (`1x` / `120x` / `Instant`) selected. It calls
`POST /api/demo/reset` then `POST /api/demo/trigger`, and reports the run as
**allowed / downgraded / blocked / failed** counted from the rows that actually
landed. Without `GEMINI_API_KEY`, audit stages fail and the Audit page shows the
stage-level error instead of an empty "no flagged calls" result.

---

## API Contract

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/` | Health check (`{"status": "online", "service": "BurnBrake"}`) |
| `GET` | `/api/metrics` | Total spend, total calls, blocked calls, and per-agent breakdown |
| `GET` | `/api/calls?limit=30` | Recent intercepted LLM calls |
| `POST` | `/proxy/v1/chat/completions` | OpenAI-compatible proxy with circuit breaker & auto-downgrade |
| `POST` | `/api/demo/trigger` | Runs simulated `research-bot` and `summary-bot` in background |
| `POST` | `/api/audit` | Runs 3-step LangGraph cost audit for an `agent_id` |
| `GET` | `/api/report/{agent_id}` | Fetches the latest Cost Autopsy Report for an agent |
| `GET` | `/api/agents` | Per-agent spend, calls, blocked count and policy |
| `GET` | `/api/analytics` | `timeseries`, `by_model`, and `summary` over the last 100 calls |
| `POST` | `/api/demo/reset` | Wipes `llm_calls` and `reports` before a demo |
| `PUT` | `/api/policies/{agent_id}` | Persists `is_paused`, `budget_limit_usd`, `rate_limit_rpm`, `circuit_open`, `auto_downgrade` |
| `POST` | `/api/policies/{agent_id}/apply` | Enables `auto_downgrade` and resets `circuit_open` |
| `POST` | `/api/policies/{agent_id}/reset` | Restores default policy for an agent |

---

## License

This project is licensed under the MIT License — see [LICENSE](LICENSE) for details.
