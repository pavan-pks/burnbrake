CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS llm_calls (
  id SERIAL PRIMARY KEY,
  agent_id VARCHAR NOT NULL,
  task_id VARCHAR,
  prompt TEXT NOT NULL,
  response TEXT,
  model VARCHAR NOT NULL,
  tokens_in INTEGER DEFAULT 0,
  tokens_out INTEGER DEFAULT 0,
  cost_usd FLOAT DEFAULT 0.0,
  saved_usd FLOAT DEFAULT 0.0,
  is_blocked BOOLEAN DEFAULT FALSE,
  latency_ms INTEGER DEFAULT 0,
  embedding vector(768),
  timestamp TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE llm_calls ADD COLUMN IF NOT EXISTS saved_usd FLOAT DEFAULT 0.0;
ALTER TABLE llm_calls ADD COLUMN IF NOT EXISTS is_blocked BOOLEAN DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS llm_calls_embedding_idx
  ON llm_calls USING hnsw (embedding vector_cosine_ops);

CREATE TABLE IF NOT EXISTS agent_policies (
  agent_id VARCHAR PRIMARY KEY,
  circuit_open BOOLEAN DEFAULT FALSE,
  auto_downgrade BOOLEAN DEFAULT FALSE,
  is_paused BOOLEAN DEFAULT FALSE,
  budget_limit_usd FLOAT DEFAULT 1.0,
  rate_limit_rpm INTEGER DEFAULT 30,
  blocked_calls INTEGER DEFAULT 0,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE agent_policies ADD COLUMN IF NOT EXISTS is_paused BOOLEAN DEFAULT FALSE;
ALTER TABLE agent_policies ADD COLUMN IF NOT EXISTS budget_limit_usd FLOAT DEFAULT 1.0;
ALTER TABLE agent_policies ADD COLUMN IF NOT EXISTS rate_limit_rpm INTEGER DEFAULT 30;
ALTER TABLE agent_policies ADD COLUMN IF NOT EXISTS blocked_calls INTEGER DEFAULT 0;

CREATE TABLE IF NOT EXISTS reports (
  id SERIAL PRIMARY KEY,
  agent_id VARCHAR NOT NULL,
  markdown TEXT NOT NULL,
  total_waste_usd FLOAT DEFAULT 0.0,
  total_overspend_usd FLOAT DEFAULT 0.0,
  grand_total_usd FLOAT DEFAULT 0.0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
