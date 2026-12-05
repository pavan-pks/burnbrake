# BurnBrake — Backend Handover Document

> **Branch:** `backend` | **Directory:** `backend/` | **Latest Code Commit:** `3f2c65c`

---

## 1. Branch & File Inventory

- **Current Git Branch:** `backend` (tracking `origin/backend`)
- **Files in `backend/`:**

| File | Responsibility |
| :--- | :--- |
| `backend/requirements.txt` | Python dependencies (`fastapi`, `uvicorn`, `litellm`, `langgraph`, `pydantic`, `psycopg2-binary`, `pgvector`, `google-genai`, `httpx`, `python-dotenv`). |
| `backend/.env.example` | Environment variable template (`GEMINI_API_KEY`, `DATABASE_URL`, `ALLOWED_ORIGINS`). |
| `backend/schema.sql` | Idempotent PostgreSQL + `pgvector` schema (`llm_calls`, `agent_policies`, `reports`, and `llm_calls_embedding_idx`). |
| `backend/database.py` | SSL-aware Neon PostgreSQL connection helper and all CRUD, vector similarity, policy, and report queries. |
| `backend/embeddings.py` | `get_embedding(text)` wrapper calling `gemini-embedding-001` (`768` dims) with `[0.0] * 768` fallback on error. |
| `backend/agents/__init__.py` | Package marker for `backend/agents/`. |
| `backend/agents/schemas.py` | Strict Pydantic v2 models (`RedundancyFlag`, `RedundancyOutput`, `ModelRouterFlag`, `ModelRouterOutput`, `ReportOutput`, `BurnBrakeState`). |
| `backend/agents/redundancy_detector.py` | LangGraph Node 1: detects semantic loop duplicates (`> 0.92`) and structural prompt bloat (`tokens_in > 2000` and `> 15x` `tokens_out`). |
| `backend/agents/model_router.py` | LangGraph Node 2: batch-scores expensive-model calls (1–10) in one `gemini/gemini-3.5-flash-lite` call and flags `complexity < 4`. |
| `backend/agents/report_generator.py` | LangGraph Node 3: generates CFO-friendly Markdown Cost Autopsy Report via `gemini/gemini-3.5-flash-lite` (with deterministic fallback) and saves to `reports`. |
| `backend/graph.py` | Compiles LangGraph `StateGraph` (`redundancy_detector -> model_router -> report_generator -> END`) with conditional `error_handler` routing. |
| `backend/proxy.py` | OpenAI-compatible `POST /proxy/v1/chat/completions` middleware with circuit breaker, auto-downgrade, simulated pricing, and non-blocking logging. |
| `backend/victim_agent.py` | `run_victim_simulation(base_url)` sending real HTTP requests through the proxy for `research-bot` and `summary-bot`. |
| `backend/main.py` | FastAPI app (`"BurnBrake API"`), CORS configuration, startup `init_db()`, and all REST endpoints. |

---

## 2. Model & Embedding Verification

- **Inference Model:** `gemini/gemini-3.5-flash-lite` (called via `litellm.completion` in `backend/proxy.py`, `backend/agents/model_router.py`, and `backend/agents/report_generator.py`).
- **Embedding Model:** `gemini-embedding-001` with `config={"output_dimensionality": 768}` (called via `google.genai.Client.models.embed_content` in `backend/embeddings.py`).
- **Vector Schema (`backend/schema.sql`):**
  - `llm_calls.embedding` is defined as `vector(768)`.
  - Index `llm_calls_embedding_idx` is defined as `CREATE INDEX IF NOT EXISTS llm_calls_embedding_idx ON llm_calls USING hnsw (embedding vector_cosine_ops);` (no `ivfflat`, safe on empty tables).

---

## 3. Proxy & Circuit Breaker Flow (`POST /proxy/v1/chat/completions`)

Implemented in `backend/proxy.py`:

1. **Header Extraction:** Reads `X-Agent-ID` (defaults to `"default-agent"`) and `X-Task-ID` (defaults to `"default-task"`).
2. **Policy Lookup (`get_policy(agent_id)`):** Queries `agent_policies` in Neon Postgres (defaults to `circuit_open=False, auto_downgrade=False` if no row exists).
   - If `circuit_open` is `True`: immediately returns HTTP `429` with `{"error": "BurnBrake Circuit Breaker: Runaway loop halted for this agent."}` without calling the LLM.
   - If `auto_downgrade` is `True`: rewrites `effective_model` to `"gemini-3.5-flash-lite"` (cheap tier).
3. **LLM Forwarding & Simulated Pricing:**
   - Calls `litellm.completion(model="gemini/gemini-3.5-flash-lite", messages=..., num_retries=1)` and measures `latency_ms`.
   - Computes simulated enterprise USD cost based on `effective_model`:
     - Cheap tier (contains `"mini"`, `"flash"`, or `"lite"`): `$0.15 / 1M` input tokens + `$0.60 / 1M` output tokens.
     - Expensive tier (all others, e.g. `gpt-4o`): `$2.50 / 1M` input tokens + `$10.00 / 1M` output tokens.
4. **Immediate Response:** Returns OpenAI-formatted JSON (`id`, `choices`, `usage`) immediately to the caller.
5. **Non-Blocking Background Logging & Circuit Tripping (`_log_and_check_circuit` via FastAPI `BackgroundTasks`):**
   - Generates the 768-dim embedding via `get_embedding(prompt_text)`.
   - Inserts the call record into `llm_calls` via `insert_call(...)`.
   - Calls `count_recent_similar_calls(agent_id, embedding, minutes=5)` (queries `1.0 - (embedding <=> %s::vector) > 0.92`, guarding against `NaN` zero vectors).
   - If `similar_count >= 3`, calls `trip_circuit_policy(agent_id)` so subsequent requests for that agent receive HTTP `429`.

---

## 4. LangGraph Audit Pipeline & Math

Implemented in `backend/graph.py` and `backend/agents/`:

1. **Node 1 — `redundancy_detector_node` (`backend/agents/redundancy_detector.py`):**
   - Calls `get_redundant_pairs(agent_id, lookback_hours)` which joins `llm_calls a` and `llm_calls b` on `a.agent_id = b.agent_id AND a.id < b.id` with cosine similarity `1.0 - (a.embedding <=> b.embedding) > 0.92` and `NaN` guard `(a.embedding <=> b.embedding) <> 'NaN'::float8`.
   - **Single-Count Math Guarantee:** SQL uses `SELECT DISTINCT ON (b.id)` and Python tracks `seen_duplicate_ids`, ensuring each duplicate call `b.cost_usd` is counted **at most once** (never inflated by $N^2$ pair combinations).
   - Also flags structural prompt bloat (`tokens_in > 2000` and `tokens_in > tokens_out * 15`), skipping additional waste attribution if `call["id"]` was already counted in `seen_duplicate_ids`.
2. **Node 2 — `model_router_node` (`backend/agents/model_router.py`):**
   - Filters `get_calls_for_agent(agent_id, lookback_hours)` for expensive models (not containing `"mini"`, `"flash"`, or `"lite"`).
   - **Single Batched LLM Call:** Sends all candidate `(call_id, prompt[:400])` items in **one** `litellm.completion(model="gemini/gemini-3.5-flash-lite", ...)` request expecting a JSON array `[{"call_id": int, "complexity": int}]`.
   - Flags calls with `complexity < 4`, computes `cost_mini_usd` (`$0.15/1M` in, `$0.60/1M` out), and `overspend_usd = max(0.0, cost_actual_usd - cost_mini_usd)`.
3. **Node 3 — `report_generator_node` (`backend/agents/report_generator.py`):**
   - Uses `gemini/gemini-3.5-flash-lite` to generate a Markdown **BurnBrake Cost Autopsy Report** (Executive Summary, Repeated Loop & Bloat Findings, Overprovisioned Model Findings, Compounding History Growth Risk noting ~9x cost for 30-step vs 10-step loops, and Recommended Policy Fixes).
   - If the LLM call fails, falls back to `_deterministic_fallback_markdown(...)` so a complete report is always returned and saved via `save_report(...)`.
4. **Error Handling (`error_handler_node` in `backend/graph.py`):**
   - Conditional edges check `state.node_error` after `redundancy_detector` and `model_router`. If set, execution routes to `error_handler`, which populates any missing `RedundancyOutput`, `ModelRouterOutput`, or `ReportOutput` with error details instead of crashing.

---

## 5. API Endpoint Contract Check

All endpoints are exposed in `backend/main.py` (plus `backend/proxy.py`):

1. **`GET /`**
   - Response (`200`): `{"status": "online", "service": "BurnBrake"}`
2. **`GET /api/metrics`**
   - Response (`200`):
     ```json
     {
       "total_spend_usd": 0.0,
       "total_calls": 0,
       "blocked_calls": 0,
       "by_agent": [{"agent_id": "str", "spend_usd": 0.0, "calls": 0}]
     }
     ```
3. **`GET /api/calls?limit=30`**
   - Response (`200`):
     ```json
     [
       {
         "id": 1,
         "agent_id": "str",
         "task_id": "str",
         "prompt": "str",
         "model": "str",
         "tokens_in": 0,
         "tokens_out": 0,
         "cost_usd": 0.0,
         "latency_ms": 0,
         "timestamp": "ISO-8601 str"
       }
     ]
     ```
4. **`POST /proxy/v1/chat/completions`**
   - Headers: `X-Agent-ID` (optional, default `"default-agent"`), `X-Task-ID` (optional, default `"default-task"`)
   - Request: `{"model": "gpt-4o", "messages": [{"role": "user", "content": "..."}]}`
   - Response (`200`): `{"id": "chatcmpl-...", "choices": [{"message": {"role": "assistant", "content": "..."}}], "usage": {"prompt_tokens": 0, "completion_tokens": 0}}`
   - Response (`429` if `circuit_open=True`): `{"error": "BurnBrake Circuit Breaker: Runaway loop halted for this agent."}`
5. **`POST /api/demo/trigger`**
   - Response (`200`): `{"status": "started"}` (runs `run_victim_simulation` in `BackgroundTasks`).
6. **`POST /api/audit`**
   - Request: `{"agent_id": "research-bot", "lookback_hours": 24}`
   - Response (`200`): `{"redundancy_output": {...}, "router_output": {...}, "report_output": {...}}`
7. **`GET /api/report/{agent_id}`**
   - Response (`200`): `{"id": 1, "agent_id": "str", "markdown": "str", "total_waste_usd": 0.0, "total_overspend_usd": 0.0, "grand_total_usd": 0.0, "created_at": "ISO-8601 str"}`
   - Response (`404` if none exists): `{"detail": "No audit report found for agent '...'..."}`
8. **`POST /api/policies/{agent_id}/apply`**
   - Response (`200`): `{"status": "applied", "agent_id": "str"}`
9. **`POST /api/policies/{agent_id}/reset`** *(bonus reset helper)*
   - Response (`200`): `{"status": "reset", "agent_id": "str"}`

---

## 6. Verification & Known Gaps

### What Has Been Verified Locally
- **`python -m py_compile`:** Passed on all 11 Python files in `backend/`.
- **Dependency Installation:** Installed `backend/requirements.txt` into `backend/.venv`.
- **FastAPI `TestClient` (Mocked Empty DB):** Verified `GET /`, `GET /api/metrics`, `GET /api/calls?limit=30`, `GET /api/report/research-bot` (`404`), `POST /api/policies/research-bot/apply`, and `POST /api/policies/research-bot/reset` with mocked `database.py` functions.

### Known Gaps / Not Yet Tested Live
- **Live Neon PostgreSQL + Gemini API:** `backend/.env` is not configured in this workspace, so `init_db()` against Neon, live `gemini-embedding-001` (`768` dims), live `litellm` calls to `gemini/gemini-3.5-flash-lite`, `POST /api/demo/trigger`, and `POST /api/audit` have **not** been executed against live external services yet.
- **Note on `POST /api/demo/trigger` on Render:** `main.py` derives `base_url` from `str(request.base_url).rstrip("/")` so `victim_agent.py` calls the deployed host; verify behind Render's TLS reverse proxy whether `http://` vs `https://` works or if `http://127.0.0.1:$PORT` is needed if loopback HTTPS fails.

### Commands to Run Locally
```bash
cd backend
cp .env.example .env
# Populate GEMINI_API_KEY and DATABASE_URL in backend/.env
.venv\Scripts\uvicorn.exe main:app --reload --port 8000
```

To trigger the victim simulation once `uvicorn` is running:
```bash
curl -X POST http://127.0.0.1:8000/api/demo/trigger
```
Or run directly via Python:
```bash
backend\.venv\Scripts\python.exe -c "import asyncio, sys; sys.path.insert(0, 'backend'); from victim_agent import run_victim_simulation; asyncio.run(run_victim_simulation('http://127.0.0.1:8000'))"
```
