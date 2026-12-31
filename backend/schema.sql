CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS llm_calls (
  id SERIAL PRIMARY KEY,
  run_id TEXT DEFAULT 'live',
  agent_id VARCHAR NOT NULL,
  task_id VARCHAR,
  prompt TEXT NOT NULL,
  response TEXT,
  model VARCHAR NOT NULL,
  requested_model VARCHAR,
  served_model VARCHAR,
  pricing_simulated BOOLEAN DEFAULT TRUE,
  tokens_in INTEGER DEFAULT 0,
  tokens_out INTEGER DEFAULT 0,
  cost_usd FLOAT DEFAULT 0.0,
  unprotected_cost_usd FLOAT DEFAULT 0.0,
  saved_usd FLOAT DEFAULT 0.0,
  is_blocked BOOLEAN DEFAULT FALSE,
  block_reason TEXT DEFAULT '',
  latency_ms INTEGER DEFAULT 0,
  embedding vector(768),
  timestamp TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE llm_calls ADD COLUMN IF NOT EXISTS run_id TEXT DEFAULT 'live';
ALTER TABLE llm_calls ADD COLUMN IF NOT EXISTS requested_model VARCHAR;
ALTER TABLE llm_calls ADD COLUMN IF NOT EXISTS served_model VARCHAR;
ALTER TABLE llm_calls ADD COLUMN IF NOT EXISTS pricing_simulated BOOLEAN DEFAULT TRUE;
ALTER TABLE llm_calls ADD COLUMN IF NOT EXISTS unprotected_cost_usd FLOAT DEFAULT 0.0;
ALTER TABLE llm_calls ADD COLUMN IF NOT EXISTS saved_usd FLOAT DEFAULT 0.0;
ALTER TABLE llm_calls ADD COLUMN IF NOT EXISTS is_blocked BOOLEAN DEFAULT FALSE;
ALTER TABLE llm_calls ADD COLUMN IF NOT EXISTS block_reason TEXT DEFAULT '';
ALTER TABLE llm_calls ADD COLUMN IF NOT EXISTS would_have_blocked BOOLEAN DEFAULT FALSE;
ALTER TABLE llm_calls ADD COLUMN IF NOT EXISTS gate_timings JSONB;
ALTER TABLE llm_calls ADD COLUMN IF NOT EXISTS completion_state TEXT DEFAULT 'completed';
CREATE INDEX IF NOT EXISTS idx_llm_calls_completion_state ON llm_calls (completion_state);

CREATE INDEX IF NOT EXISTS llm_calls_embedding_idx
  ON llm_calls USING hnsw (embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS llm_calls_agent_ts_idx
  ON llm_calls (agent_id, timestamp DESC);

CREATE TABLE IF NOT EXISTS agent_policies (
  agent_id VARCHAR PRIMARY KEY,
  run_id TEXT DEFAULT 'live',
  circuit_open BOOLEAN DEFAULT FALSE,
  circuit_tripped BOOLEAN DEFAULT FALSE,
  breaker_enabled BOOLEAN DEFAULT TRUE,
  auto_downgrade BOOLEAN DEFAULT FALSE,
  is_paused BOOLEAN DEFAULT FALSE,
  budget_limit_usd FLOAT DEFAULT 1.0,
  rate_limit_rpm INTEGER DEFAULT 30,
  blocked_calls INTEGER DEFAULT 0,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE agent_policies ADD COLUMN IF NOT EXISTS run_id TEXT DEFAULT 'live';
ALTER TABLE agent_policies ADD COLUMN IF NOT EXISTS circuit_tripped BOOLEAN DEFAULT FALSE;
ALTER TABLE agent_policies ADD COLUMN IF NOT EXISTS breaker_enabled BOOLEAN DEFAULT TRUE;
ALTER TABLE agent_policies ADD COLUMN IF NOT EXISTS is_paused BOOLEAN DEFAULT FALSE;
ALTER TABLE agent_policies ADD COLUMN IF NOT EXISTS budget_limit_usd FLOAT DEFAULT 1.0;
ALTER TABLE agent_policies ADD COLUMN IF NOT EXISTS rate_limit_rpm INTEGER DEFAULT 30;
ALTER TABLE agent_policies ADD COLUMN IF NOT EXISTS blocked_calls INTEGER DEFAULT 0;
ALTER TABLE agent_policies ADD COLUMN IF NOT EXISTS allowed_purpose TEXT DEFAULT '';
ALTER TABLE agent_policies ADD COLUMN IF NOT EXISTS enforcement_mode VARCHAR DEFAULT 'enforce';
ALTER TABLE agent_policies ADD COLUMN IF NOT EXISTS fail_mode VARCHAR DEFAULT 'open';

CREATE TABLE IF NOT EXISTS reports (
  id SERIAL PRIMARY KEY,
  run_id TEXT DEFAULT 'live',
  agent_id VARCHAR NOT NULL,
  markdown TEXT NOT NULL,
  total_waste_usd FLOAT DEFAULT 0.0,
  total_overspend_usd FLOAT DEFAULT 0.0,
  grand_total_usd FLOAT DEFAULT 0.0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE reports ADD COLUMN IF NOT EXISTS run_id TEXT DEFAULT 'live';

CREATE TABLE IF NOT EXISTS upstream_credentials (
  id SERIAL PRIMARY KEY,
  label VARCHAR NOT NULL,
  provider VARCHAR NOT NULL,
  encrypted_key TEXT NOT NULL,
  key_hint VARCHAR NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS virtual_keys (
  id SERIAL PRIMARY KEY,
  key_hash VARCHAR NOT NULL UNIQUE,
  key_prefix VARCHAR NOT NULL,
  agent_id VARCHAR NOT NULL,
  credential_id INTEGER NOT NULL REFERENCES upstream_credentials(id) ON DELETE CASCADE,
  label VARCHAR NOT NULL DEFAULT '',
  revoked BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workbench_settings (
  id INTEGER PRIMARY KEY DEFAULT 1,
  guardrails_enabled BOOLEAN DEFAULT FALSE,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO workbench_settings (id, guardrails_enabled)
VALUES (1, TRUE)
ON CONFLICT (id) DO NOTHING;
