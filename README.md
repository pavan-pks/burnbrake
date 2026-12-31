# BurnBrake

<div align="center">
  <img src="frontend/public/favicon.svg" alt="BurnBrake logo" width="56" height="56" />
  <p><strong>Inline AI Spend Circuit Breaker, Encrypted Virtual Key Vault, and LangGraph Cost Auditor</strong></p>

  <p>
    <a href="https://github.com/pavan-pks/burnbrake/actions/workflows/ci.yml"><img src="https://github.com/pavan-pks/burnbrake/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <img src="https://img.shields.io/badge/Zyrelyx_Hackathon-Dec_2026-d9381e?style=flat-square" alt="Zyrelyx Hackathon Dec 2026" />
    <img src="https://img.shields.io/badge/License-MIT-6a6a6a?style=flat-square" alt="MIT License" />
  </p>

  <p>
    <a href="https://burnbrake-coral.vercel.app">Live App (Vercel)</a> ·
    <a href="https://burnbrake-production.up.railway.app">Live API (Railway)</a> ·
    <a href="https://burnbrake-production.up.railway.app/docs">Swagger /docs</a> ·
    <a href="https://youtu.be/NOKNWn02j6w">Demo Video</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#verification--reproducible-benchmarks">Benchmarks &amp; Tests</a> ·
    <a href="#setup--environment">Setup</a>
  </p>
</div>

<div align="center">
  <table>
    <tr>
      <td align="center" width="76%">
        <img src="docs/assets/pipeline.png" alt="Interactive Policy Pipeline" width="100%" /><br />
        <sub><b>Interactive Policy Pipeline</b> — 7-node React Flow guardrails per agent</sub>
      </td>
      <td align="center" width="24%">
        <img src="docs/assets/trace-waterfall.png" alt="Gate-by-Gate Trace Waterfall" width="100%" /><br />
        <sub><b>Trace Waterfall</b> — Per-gate millisecond breakdown</sub>
      </td>
    </tr>
  </table>
</div>

---

## Executive Summary

A single looping AI agent can burn $400 of your API budget while you grab coffee—and OpenAI only emails you after the invoice clears. BurnBrake stops it in flight: a 2-line drop-in, OpenAI-compatible firewall that kills runaway loops in `9.67 ms`, blocks off-scope misuse with `0.0%` false positives on our curated 35-case Purpose Guard eval set (12 injection/keyword-stuffing, 3 paraphrased SQL analytics, 20 support/SQL), and holds budget overshoot to `$0.00` across `1–50` concurrent agents.

| | Provider Dashboards | DIY Middleware | **BurnBrake** |
| :--- | :--- | :--- | :--- |
| **Stops runaway loops?** | No (alerts *after* billing) | Manual code per app | **Yes — inline `429` in `9.67 ms`** |
| **Blocks off-scope misuse?** | No | No | **Yes — Purpose Guard (`403`, `0.0%` FP on curated eval)** |
| **Prevents burst overshoot?** | No | Race-prone DB checks | **Yes — `$0.00` overshoot (1→50 threads)** |
| **Setup time** | Built-in | Days of custom code | **2-line OpenAI SDK swap** |

**BurnBrake** is an OpenAI-compatible HTTP proxy (`POST /proxy/v1/chat/completions`) and React/React Flow control plane (`frontend/`) that sits inline between AI applications and upstream LLM providers (OpenAI, Anthropic, Google Gemini, Groq). Built with FastAPI, LiteLLM, LangGraph, PostgreSQL + `pgvector`, `cryptography` (Fernet), React 18, TypeScript, `@xyflow/react`, and Recharts.

### How BurnBrake Differs from Incumbents
LiteLLM, Portkey, OpenRouter, and Cloudflare AI Gateway enforce spend caps by reconciling spend after or alongside async accounting, which admits a concurrency overshoot when parallel requests race past the ceiling before settlement. BurnBrake admits every request on a per-agent locked reservation (`_ReservationTracker`) before upstream dispatch—holding concurrent burst overshoot to `$0.00` across 1–50 threads—alongside inline Purpose Guard (`403`) and `_PromptLoopCache` (`429`).

> **Live Demo Access:** The public Vercel app works out of the box without an `X-Operator-Key` (the sandbox leaves `OPERATOR_API_KEY` unset for judge testing; self-hosted deployments can set `OPERATOR_API_KEY` and enter it in the topbar).

---

## Implemented Capabilities

- **Encrypted Key Vault & Scoped Virtual Keys (`backend/vault.py`):** Upstream provider keys are encrypted at rest with `cryptography.fernet` (`upstream_credentials`). Operators issue one-time `bb_live_...` tokens stored as SHA-256 hashes (`virtual_keys`), rotate active keys, or permanently delete revoked keys (`DELETE /api/keys/{id}?permanent=true`). Proxy calls resolve `agent_id` server-side from the key hash, ignore spoofed `X-Agent-ID` headers, and return OpenAI-shaped `HTTP 401` on invalid or revoked keys.
- **Purpose-Bound Blocking (`backend/purpose_guard.py`):** Agents declare an `allowed_purpose`. Off-scope prompts are blocked before dispatch with `HTTP 403` (`off_scope_purpose`), logged with `block_reason`, and published over SSE.
- **Loop & Atomic Cap Breakers (`backend/proxy.py`):**
  - `_PromptLoopCache` short-circuits exact normalized repeat prompts on the 4th+ call within 5 minutes (`HTTP 429`).
  - Bounded 768-dim `pgvector` HNSW cosine similarity (`> 0.92`, `>= 3` similar calls in 5m) trips the circuit breaker.
  - `_ReservationTracker` uses a `threading.Lock()` over `(db_spend + in_flight_spend + reserved_cost)` and `(db_rpm + in_flight_calls)` so concurrent bursts do not overshoot caps.
- **Fast-Path Downgrade & Frontier Fallback (`backend/proxy.py`):** Routine prompts downgrade to economical tiers (`gpt-4o-mini`, `claude-3-5-haiku`, `gemini-3.5-flash-lite`, `groq/llama-3.1-8b-instant`) using `MODEL_PRICING_PER_1M`. If a downgraded response fails `response_format: {"type": "json_object"}` parsing or `tool_choice: "required"`, BurnBrake retries automatically on the requested frontier model and bills both attempts.
- **Shadow & Fail-Mode Contracts (`backend/proxy.py`, `backend/database.py`):** Per-agent `enforcement_mode` (`"enforce"` | `"shadow"`) dry-runs Purpose Guard and Loop/Cap rules (`WOULD_BLOCK_403` / `WOULD_BLOCK_429`, `would_have_blocked=True`) without blocking traffic, while `fail_mode` (`"open"` | `"closed"`) defines whether internal gate timeouts (`> 2.0s`) bypass upstream (`FAIL_OPEN_BYPASS`) or return `HTTP 503` (`proxy_fail_closed`).
- **Live Cap-Tied Projections (`backend/projections.py`):** `GET /api/projections` computes rolling `$/hr` burn rate, projected 24h/30d spend, and `hours_to_cap_exhaustion` per agent and fleet-wide.
- **3-Node LangGraph Cost Audit (`backend/graph.py`, `backend/agents/`):** `redundancy_detector` → **Complexity Auditor** (`model_router`, with deterministic heuristic fallback) → `report_generator` (Groq/Gemini + deterministic Markdown fallback). Duplicate call IDs are excluded downstream so `grand_total_usd <= total_spend`, and `POST /api/audit` returns per-node `trace` timings (`total_ms`, `status`, `error`).
- **Multi-Agent Cost-Governance Graph (`backend/agents/governance_graph.py`, `backend/agents/tools.py`):** Idiomatic LangGraph `StateGraph` with 5 `@tool`s + `ToolNode`, conditional routing (`triage_supervisor` → `healthy` short-circuit | `loop_storm` → `forensics_agent` → `policy_simulator_agent` | `scope_drift` → `purpose_tuner_agent`), `verifier_node` retry loop (up to 2 retries), `MemorySaver()` checkpointing keyed by `thread_id`, and native `interrupt()` / `Command(resume=...)` human approval via `POST /agents/investigate` and `POST /agents/approve`.
- **Agents-First Control Center (`frontend/`) & External Proof App (`demo-company/`):** Interactive 7-node `@xyflow/react` policy pipeline (`PolicyFlowCanvas.tsx`), risk-sorted `AgentsPage.tsx` with `1h | 24h | 7d` windowing, `CallTracePanel.tsx` with gate-by-gate millisecond waterfall (`gate_timings`) and `Copy as cURL`, PR-style Diff/Merge on `Audit.tsx`, and standalone **Northstar Desk AI** (`demo-company/index.html`) wired to `/proxy/v1/chat/completions`.

---

## Architecture

```mermaid
flowchart TB
  subgraph DP["Data Plane — Inline Proxy (POST /proxy/v1/chat/completions, stream & non-stream)"]
    C["Caller (bb_live_... or Upstream Key)"] --> V["01 Vault Auth (Fernet + agent_id binding -> 401)"]
    V --> G1["02 Kill Switch (is_paused / circuit_tripped -> 429)"]
    G1 --> G2["03 Purpose Guard (allowed_purpose -> 403)"]
    G2 --> G3["04 Loop & Atomic Cap (_PromptLoopCache + pgvector + _ReservationTracker -> 429)"]
    G3 --> G4["05 Fast-Path Downgrade + JSON/Tool Fallback"]
    G4 --> L["litellm.acompletion (in-memory key)"]
  end

  DP --> SSE["GET /api/stream (SSE)"]
  DB[("Neon PostgreSQL + pgvector")] <--> DP

  subgraph CP["Control / Governance Plane — LangGraph (POST /api/audit & POST /agents/investigate)"]
    A1["Node 01: redundancy_detector"] --> A2["Node 02: Complexity Auditor"]
    A2 --> A3["Node 03: report_generator"]
    T["triage_supervisor"] -->|healthy| END_H["END (noop)"]
    T -->|loop_storm| F["forensics_agent + ToolNode"]
    F --> S["policy_simulator_agent + ToolNode"]
    T -->|scope_drift| PT["purpose_tuner_agent + ToolNode"]
    S --> V["verifier_node (retries <= 2)"]
    PT --> V
    V -->|pass| H["human_approval (MemorySaver + interrupt)"]
  end

  DB <--> PROJ["GET /api/projections"]
  DB <--> CP
```

### Honest Trade-Offs & Limitations
- **Proxy-routed traffic only:** Protects explicit HTTP LLM traffic routed through BurnBrake (`/proxy/v1/chat/completions`), not out-of-band spend made directly against provider keys.
- **Sync DB driver under heavy concurrency:** Current DB calls use sync `psycopg2` wrapped in `ThreadPoolExecutor`, causing latency to climb under heavy concurrency (`2.94 ms` @ 1T → `~234 ms` @ 50T on a 2-CPU box). Migrating to `asyncpg` is the next scaling milestone.
- **Single-instance deployment profile:** Tuned for a single 512 MB container (`314.3 MiB` startup RSS, `344.4 MiB` peak under 50-way concurrency); multi-region HA would move `_ReservationTracker` and `_PromptLoopCache` to Redis or PostgreSQL advisory locks.
- **Deterministic pre-filter scope:** `58/58` (`0.0%` FP on our curated 35-case Purpose Guard eval set: 20 support/SQL, 12 injection/keyword-stuffing, 3 paraphrased SQL analytics prompts). Genuine off-scope and prompt-injection patterns are hard-blocked at `HTTP 403`; zero-overlap prompts with no usable embedding are allowed and flagged (`NEEDS_REVIEW`) rather than hard-blocked.

## Failure Semantics

- **`aborted` vs. `failed` (`completion_state`):** When a client abandons an SSE stream mid-flight (`GeneratorExit` or `asyncio.CancelledError`), BurnBrake releases the reservation, logs `completion_state = "aborted"` with the partial text and proportional token cost (`saved_usd = 0.0`), and excludes it from loop-similarity counters (`count_recent_similar_calls`) while keeping its real spend in cap projections. When an upstream provider raises an exception, the call is marked `"failed"` and its reservation is released without counting toward similarity.
- **Reservation TTL & Self-Healing Sweep:** Every in-flight reservation carries a `120s` TTL (`BURNBRAKE_RESERVATION_TTL_S`). Both admission checks and a 15-second background sweeper (`sweep_expired`) reclaim expired leases automatically, so a leaked reservation self-heals within one sweep interval (`GET /api/reservations` exposes live in-flight leases).
- **Process Crash:** Reservations are held in-memory per gateway process. On process crash or restart, in-memory reservations are cleared, which is safe for admission (no stale locks), though a crashed replica does not restore prior in-flight accounting until new calls arrive.

### Known Trade-offs & Production Roadmap
- Redis / Postgres advisory locks for multi-replica `_ReservationTracker` & `_PromptLoopCache`
- AWS KMS / Vault integration + Fernet master-key rotation
- Full RBAC & policy-change audit trail
- Slack / PagerDuty webhooks on circuit trip & 80% budget threshold
- Provider billing reconciliation API

---

## Repository Layout

| Path | Contents |
| :--- | :--- |
| `backend/` | `main.py`, `proxy.py`, `vault.py`, `purpose_guard.py`, `projections.py`, `database.py`, `embeddings.py`, `events.py`, `graph.py`, `victim_agent.py`, `schema.sql`, `Dockerfile`, `agents/`, `tests/` |
| `frontend/src/pages/` | `AgentsPage.tsx`, `AgentDetailPage.tsx`, `KeysPage.tsx`, `Audit.tsx`, `Docs.tsx`, `About.tsx` |
| `frontend/src/components/` | `PolicyFlowCanvas.tsx` (`@xyflow/react`), `CallTracePanel.tsx`, `Layout.tsx`, `BurnBrakeLogo.tsx`, `MetricCard.tsx`, `SectionCard.tsx`, `Icons.tsx` |
| `frontend/src/` | `App.tsx`, `lib/api.ts`, `styles/tokens.css`, `styles/base.css`, `test/setup.ts`, `__tests__/App.test.tsx` |
| `demo-company/` | Standalone **Northstar Desk AI** (`index.html`, `README.md`) wired to `/proxy/v1/chat/completions` |
| Root | `Dockerfile`, `fly.toml`, `docker-compose.yml`, `.env.example`, `start.bat`, `.github/workflows/ci.yml` |

---

## Verification & Reproducible Benchmarks

| Suite | Command | Observed Result | Scope / Conditions |
| :--- | :--- | :--- | :--- |
| Backend unit & API | `pytest -q` | **72 passed, 2 skipped** | Uses `InMemoryFakeDB` + mocked `litellm.acompletion` (includes `5` multi-agent LangGraph tests, `5` completion-state tests, `7` reservation-lease tests, and `7` Purpose Guard fail-open/regex test cases); `test_postgres_integration.py` skips when `TEST_DATABASE_URL` is unset |
| Real PostgreSQL + `pgvector` | `pytest tests/test_postgres_integration.py -v` | **2 tests** (runs in CI) | Runs against `pgvector/pgvector:pg16` in `.github/workflows/ci.yml` (`postgres-integration` job) |
| Frontend build & tests | `npm run build && npm test` | **6 passed** | `tsc --noEmit`, `vite build`, and Vitest (`frontend/src/__tests__/App.test.tsx`) |
| Adversarial gate eval | `python tests/eval_gates.py` | **58 / 58 (`0.0%` FP on curated eval set)** | Curated labeled eval set: Purpose Guard (35 cases incl. 12 injection/keyword-stuffing & 3 paraphrased SQL prompts), Loop Cache (15 cases), Frontier Fallback (8 cases) |
| Live Uvicorn scale sweep | `python scripts/bench_scale.py` | **9.67 ms median (`78.0 req/s`), 143.27 ms @ 10T (`66.2 req/s`), `$0.00` overshoot, 0 leaks** | 1→50 concurrent `httpx.AsyncClient` requests against live local Uvicorn (`314.3 MiB` startup RSS, `344.4 MiB` peak on 512 MB VM) |
| In-process proxy benchmark | `python tests/benchmark_proxy.py` | **11.19 ms median block, 84.3% spend saved** | 50 requests (30 loop), `27` blocked (`429`), `20` downgraded (`200`), `12.44 ms` p95 block |
| Stress & failure-mode suite | `python tests/stress_test.py` | **5 / 5 PASS** | 20-thread burst (`$0.00` overshoot), 50x 200 vs 50x 403/429 latency, loop fuzzing (0% FP), streaming TTFT & abort, `fail_mode` (`open`->`200`, `closed`->`503`) |

---

## Setup & Environment

### 2-Line Drop-In (OpenAI SDK)
```python
from openai import OpenAI

client = OpenAI(
    base_url="https://burnbrake-production.up.railway.app/proxy/v1",
    api_key="bb_live_...",
)
```

### Self-Host Locally (Docker Compose)
```bash
cp .env.example .env
docker compose up --build
# Frontend: http://localhost:5173 | Backend API: http://localhost:8000/docs
```

### Windows Quick Start
```powershell
.\start.bat
```

### Manual Setup (Backend, Frontend & External Demo App)
```bash
# 1. Backend
cd backend
python -m venv .venv
# Linux/macOS: source .venv/bin/activate | Windows: .venv\Scripts\activate
pip install -r requirements.txt pytest
cp .env.example .env
uvicorn main:app --reload --port 8000

# 2. Frontend
cd ../frontend
npm install
cp .env.local.example .env.local
npm run dev

# 3. External Demo App (Northstar Desk AI)
cd ../demo-company
python -m http.server 4000
# Open http://localhost:4000, set Proxy Base URL to http://localhost:8000/proxy/v1 (or https://burnbrake-production.up.railway.app/proxy/v1) and paste a bb_live_... key
```

| Variable | Purpose |
| :--- | :--- |
| `DATABASE_URL` | PostgreSQL connection string (`pgvector` required) |
| `BURNBRAKE_ENCRYPTION_KEY` | Required secret for Fernet encryption of `upstream_credentials` |
| `GROQ_API_KEY` | Optional; routes LangGraph audit calls to Groq |
| `GEMINI_API_KEY` | Optional; used for `gemini-embedding-001` embeddings and fallback audit LLM |
| `OPERATOR_API_KEY` | Optional; when set, mutating, audit, and call-log routes require `X-Operator-Key` |
| `ALLOW_UNAUTHENTICATED_PROXY` | Optional (`true`/`false`); defaults open only when `OPERATOR_API_KEY` is unset |
| `ALLOWED_ORIGINS` | Comma-separated CORS origins (defaults to `*`) |
| `VITE_API_URL` | Frontend build-time backend URL (e.g. `https://burnbrake-production.up.railway.app`) |

---

## Third-Party Attribution & License

Built during the Zyrelyx Global AI Hackathon (**Dec 1 – Dec 31, 2026**). Open-source and external components used: FastAPI, Uvicorn, Pydantic, LiteLLM, LangGraph, `psycopg2`, `pgvector`, `cryptography`, Neon PostgreSQL, Google Gemini (`google-genai`), Groq, React, Vite, `@xyflow/react`, Recharts, `react-markdown`, Vitest, and Shields.io.

- **Author:** Pavan (`pavan-pks`) · **License:** [MIT](LICENSE)
