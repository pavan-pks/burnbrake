import os
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Optional

import psycopg2
from dotenv import load_dotenv
from psycopg2.extras import RealDictCursor

load_dotenv()

SCHEMA_PATH = Path(__file__).resolve().parent / "schema.sql"


def _get_database_url() -> str:
    url = os.getenv("DATABASE_URL", "").strip()
    if not url:
        raise RuntimeError("DATABASE_URL environment variable is not set.")
    return url


@contextmanager
def get_connection():
    """Yield a PostgreSQL connection with SSL enabled for remote hosts."""
    url = _get_database_url()
    connect_kwargs: dict[str, Any] = {"cursor_factory": RealDictCursor}
    if "sslmode=" not in url and "localhost" not in url and "127.0.0.1" not in url:
        connect_kwargs["sslmode"] = "require"

    conn = psycopg2.connect(url, **connect_kwargs)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _format_vector(embedding: Optional[list[float]]) -> Optional[str]:
    if not embedding or len(embedding) != 768:
        return None
    return "[" + ",".join(str(float(x)) for x in embedding) + "]"


def init_db() -> None:
    """Initialize pgvector extension, tables, and HNSW index idempotently."""
    schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(schema_sql)


def insert_call(call_data: dict[str, Any]) -> int:
    """Insert a proxied LLM call into llm_calls and return its ID."""
    vector_literal = _format_vector(call_data.get("embedding"))
    query = """
        INSERT INTO llm_calls (
            agent_id, task_id, prompt, response, model,
            tokens_in, tokens_out, cost_usd, saved_usd, is_blocked,
            latency_ms, embedding, timestamp
        )
        VALUES (
            %s, %s, %s, %s, %s,
            %s, %s, %s, %s, %s,
            %s, %s::vector, COALESCE(%s::timestamptz, NOW())
        )
        RETURNING id;
    """
    params = (
        call_data["agent_id"],
        call_data.get("task_id"),
        call_data["prompt"],
        call_data.get("response"),
        call_data["model"],
        int(call_data.get("tokens_in", 0)),
        int(call_data.get("tokens_out", 0)),
        float(call_data.get("cost_usd", 0.0)),
        float(call_data.get("saved_usd", 0.0)),
        bool(call_data.get("is_blocked", False)),
        int(call_data.get("latency_ms", 0)),
        vector_literal,
        call_data.get("timestamp"),
    )
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(query, params)
            row = cur.fetchone()
            return int(row["id"]) if row else 0


def get_analytics() -> dict[str, Any]:
    """Return chronological timeseries, model breakdown, and summary metrics over the last 100 calls."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    agent_id,
                    model,
                    COALESCE(tokens_in, 0)::int AS tokens_in,
                    COALESCE(tokens_out, 0)::int AS tokens_out,
                    COALESCE(cost_usd, 0.0)::float AS cost_usd,
                    COALESCE(saved_usd, 0.0)::float AS saved_usd,
                    COALESCE(is_blocked, FALSE) AS is_blocked,
                    COALESCE(latency_ms, 0)::int AS latency_ms,
                    timestamp
                FROM (
                    SELECT *
                    FROM llm_calls
                    ORDER BY timestamp DESC, id DESC
                    LIMIT 100
                ) recent
                ORDER BY timestamp ASC, id ASC;
                """
            )
            rows = cur.fetchall() or []

            cur.execute(
                """
                SELECT
                    (SELECT COUNT(DISTINCT agent_id)::int FROM llm_calls) AS active_agents,
                    (SELECT COUNT(*)::int FROM agent_policies WHERE circuit_open = TRUE OR is_paused = TRUE) AS capped_agents;
                """
            )
            agent_counts = cur.fetchone() or {"active_agents": 0, "capped_agents": 0}

    cum_spend = 0.0
    cum_saved = 0.0
    total_latency = 0
    total_tokens = 0
    timeseries: list[dict[str, Any]] = []
    model_agg: dict[str, dict[str, Any]] = {}

    for r in rows:
        cost = float(r["cost_usd"] or 0.0)
        saved = float(r["saved_usd"] or 0.0)
        blocked = bool(r["is_blocked"])
        tokens = int(r["tokens_in"] or 0) + int(r["tokens_out"] or 0)
        latency = int(r["latency_ms"] or 0)
        model_name = str(r["model"])

        cum_spend += cost
        cum_saved += saved
        total_latency += latency
        total_tokens += tokens

        label = r["timestamp"].strftime("%H:%M:%S") if r["timestamp"] else "00:00:00"
        timeseries.append(
            {
                "label": label,
                "cumulative_spend_usd": round(cum_spend, 6),
                "cumulative_saved_usd": round(cum_saved, 6),
                "call_cost_usd": round(cost, 6),
                "is_blocked": blocked,
            }
        )

        entry = model_agg.setdefault(
            model_name,
            {"model": model_name, "calls": 0, "tokens": 0, "spend_usd": 0.0, "saved_usd": 0.0},
        )
        entry["calls"] += 1
        entry["tokens"] += tokens
        entry["spend_usd"] += cost
        entry["saved_usd"] += saved

    by_model = sorted(
        (
            {
                "model": m["model"],
                "calls": m["calls"],
                "tokens": m["tokens"],
                "spend_usd": round(m["spend_usd"], 6),
                "saved_usd": round(m["saved_usd"], 6),
            }
            for m in model_agg.values()
        ),
        key=lambda x: x["spend_usd"],
        reverse=True,
    )

    total_combined = cum_spend + cum_saved
    savings_rate = round((cum_saved / total_combined) * 100.0, 2) if total_combined > 0 else 0.0
    recent_30 = rows[-30:]
    avg_latency = (
        round(sum(int(r["latency_ms"] or 0) for r in recent_30) / len(recent_30), 2)
        if recent_30
        else 0.0
    )
    blocked_latencies = [int(r["latency_ms"] or 0) for r in rows if bool(r["is_blocked"])]
    gateway_overhead_ms = (
        round(sum(blocked_latencies) / len(blocked_latencies), 2)
        if blocked_latencies
        else 14.0
    )

    return {
        "timeseries": timeseries,
        "by_model": by_model,
        "summary": {
            "avg_latency_ms": avg_latency,
            "gateway_overhead_ms": gateway_overhead_ms,
            "total_tokens": total_tokens,
            "savings_rate_pct": savings_rate,
            "active_agents": int(agent_counts["active_agents"] or 0),
            "capped_agents": int(agent_counts["capped_agents"] or 0),
        },
    }


def reset_demo_data() -> None:
    """Wipe llm_calls and reports tables before a live demo."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM llm_calls;")
            cur.execute("DELETE FROM reports;")


def get_metrics() -> dict[str, Any]:
    """Return aggregate spend, call count, tripped agent count, and per-agent breakdown."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    COALESCE(SUM(cost_usd), 0.0)::float AS total_spend_usd,
                    COUNT(*)::int AS total_calls
                FROM llm_calls;
                """
            )
            totals = cur.fetchone() or {"total_spend_usd": 0.0, "total_calls": 0}

            cur.execute(
                """
                SELECT COUNT(*)::int AS blocked_calls
                FROM agent_policies
                WHERE circuit_open = TRUE;
                """
            )
            blocked = cur.fetchone() or {"blocked_calls": 0}

            cur.execute(
                """
                SELECT
                    agent_id,
                    COALESCE(SUM(cost_usd), 0.0)::float AS spend_usd,
                    COUNT(*)::int AS calls
                FROM llm_calls
                GROUP BY agent_id
                ORDER BY spend_usd DESC;
                """
            )
            by_agent_rows = cur.fetchall() or []

    return {
        "total_spend_usd": round(float(totals["total_spend_usd"]), 6),
        "total_calls": int(totals["total_calls"]),
        "blocked_calls": int(blocked["blocked_calls"]),
        "by_agent": [
            {
                "agent_id": str(r["agent_id"]),
                "spend_usd": round(float(r["spend_usd"]), 6),
                "calls": int(r["calls"]),
            }
            for r in by_agent_rows
        ],
    }


def get_all_calls(limit: int = 30) -> list[dict[str, Any]]:
    """Return the most recent intercepted LLM calls ordered by timestamp DESC."""
    safe_limit = max(1, min(int(limit), 200))
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    id,
                    agent_id,
                    COALESCE(task_id, '') AS task_id,
                    prompt,
                    model,
                    tokens_in,
                    tokens_out,
                    cost_usd,
                    latency_ms,
                    timestamp
                FROM llm_calls
                ORDER BY timestamp DESC, id DESC
                LIMIT %s;
                """,
                (safe_limit,),
            )
            rows = cur.fetchall() or []

    return [
        {
            "id": int(r["id"]),
            "agent_id": str(r["agent_id"]),
            "task_id": str(r["task_id"]),
            "prompt": str(r["prompt"]),
            "model": str(r["model"]),
            "tokens_in": int(r["tokens_in"] or 0),
            "tokens_out": int(r["tokens_out"] or 0),
            "cost_usd": float(r["cost_usd"] or 0.0),
            "latency_ms": int(r["latency_ms"] or 0),
            "timestamp": r["timestamp"].isoformat() if r["timestamp"] else "",
        }
        for r in rows
    ]


def get_redundant_pairs(agent_id: str, lookback_hours: int = 24) -> list[dict[str, Any]]:
    """
    Find semantically duplicate call pairs (cosine similarity > 0.92) within lookback_hours.
    Deduplicates on b.id so each repeated call's cost_usd is counted at most once.
    """
    hours = max(1, int(lookback_hours))
    query = """
        SELECT DISTINCT ON (b.id)
            a.id AS call_id_1,
            b.id AS call_id_2,
            (1.0 - (a.embedding <=> b.embedding))::float AS similarity_score,
            COALESCE(b.cost_usd, 0.0)::float AS wasted_usd
        FROM llm_calls a
        JOIN llm_calls b
          ON a.agent_id = b.agent_id
         AND a.id < b.id
        WHERE a.agent_id = %s
          AND a.timestamp >= NOW() - (%s * INTERVAL '1 hour')
          AND b.timestamp >= NOW() - (%s * INTERVAL '1 hour')
          AND a.embedding IS NOT NULL
          AND b.embedding IS NOT NULL
          AND (a.embedding <=> b.embedding) <> 'NaN'::float8
          AND (1.0 - (a.embedding <=> b.embedding)) > 0.92
        ORDER BY b.id, similarity_score DESC;
    """
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(query, (agent_id, hours, hours))
            rows = cur.fetchall() or []

    return [
        {
            "call_id_1": int(r["call_id_1"]),
            "call_id_2": int(r["call_id_2"]),
            "similarity_score": round(float(r["similarity_score"]), 4),
            "wasted_usd": float(r["wasted_usd"]),
        }
        for r in rows
    ]


def get_calls_for_agent(agent_id: str, lookback_hours: int = 24) -> list[dict[str, Any]]:
    """Return all calls for an agent within lookback_hours."""
    hours = max(1, int(lookback_hours))
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    id,
                    agent_id,
                    COALESCE(task_id, '') AS task_id,
                    prompt,
                    COALESCE(response, '') AS response,
                    model,
                    tokens_in,
                    tokens_out,
                    cost_usd,
                    latency_ms,
                    timestamp
                FROM llm_calls
                WHERE agent_id = %s
                  AND timestamp >= NOW() - (%s * INTERVAL '1 hour')
                ORDER BY timestamp DESC, id DESC;
                """,
                (agent_id, hours),
            )
            rows = cur.fetchall() or []

    return [
        {
            "id": int(r["id"]),
            "agent_id": str(r["agent_id"]),
            "task_id": str(r["task_id"]),
            "prompt": str(r["prompt"]),
            "response": str(r["response"]),
            "model": str(r["model"]),
            "tokens_in": int(r["tokens_in"] or 0),
            "tokens_out": int(r["tokens_out"] or 0),
            "cost_usd": float(r["cost_usd"] or 0.0),
            "latency_ms": int(r["latency_ms"] or 0),
            "timestamp": r["timestamp"].isoformat() if r["timestamp"] else "",
        }
        for r in rows
    ]


def count_recent_similar_calls(
    agent_id: str, embedding: list[float], minutes: int = 5
) -> int:
    """Count calls for agent_id within the last N minutes with cosine similarity > 0.92."""
    if not embedding or all(v == 0.0 for v in embedding):
        return 0
    vector_literal = _format_vector(embedding)
    if not vector_literal:
        return 0

    mins = max(1, int(minutes))
    query = """
        SELECT COUNT(*)::int AS cnt
        FROM llm_calls
        WHERE agent_id = %s
          AND timestamp >= NOW() - (%s * INTERVAL '1 minute')
          AND embedding IS NOT NULL
          AND (embedding <=> %s::vector) <> 'NaN'::float8
          AND (1.0 - (embedding <=> %s::vector)) > 0.92;
    """
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(query, (agent_id, mins, vector_literal, vector_literal))
            row = cur.fetchone()
            return int(row["cnt"]) if row else 0


def get_policy(agent_id: str) -> dict[str, Any]:
    """Fetch policy flags and limits for an agent, returning defaults if not present."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    agent_id,
                    circuit_open,
                    auto_downgrade,
                    COALESCE(is_paused, FALSE) AS is_paused,
                    COALESCE(budget_limit_usd, 1.0)::float AS budget_limit_usd,
                    COALESCE(rate_limit_rpm, 30)::int AS rate_limit_rpm,
                    COALESCE(blocked_calls, 0)::int AS blocked_calls
                FROM agent_policies
                WHERE agent_id = %s;
                """,
                (agent_id,),
            )
            row = cur.fetchone()

    if not row:
        return {
            "agent_id": agent_id,
            "circuit_open": False,
            "auto_downgrade": False,
            "is_paused": False,
            "budget_limit_usd": 1.0,
            "rate_limit_rpm": 30,
            "blocked_calls": 0,
        }
    return {
        "agent_id": str(row["agent_id"]),
        "circuit_open": bool(row["circuit_open"]),
        "auto_downgrade": bool(row["auto_downgrade"]),
        "is_paused": bool(row["is_paused"]),
        "budget_limit_usd": float(row["budget_limit_usd"]),
        "rate_limit_rpm": int(row["rate_limit_rpm"]),
        "blocked_calls": int(row["blocked_calls"]),
    }


def get_agent_spend(agent_id: str) -> float:
    """Return cumulative spend in USD for a single agent."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT COALESCE(SUM(cost_usd), 0.0)::float AS spend_usd
                FROM llm_calls
                WHERE agent_id = %s;
                """,
                (agent_id,),
            )
            row = cur.fetchone()
            return float(row["spend_usd"]) if row else 0.0


def count_calls_last_minute(agent_id: str) -> int:
    """Count calls made by agent_id in the last 60 seconds."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT COUNT(*)::int AS cnt
                FROM llm_calls
                WHERE agent_id = %s
                  AND timestamp >= NOW() - INTERVAL '60 seconds';
                """,
                (agent_id,),
            )
            row = cur.fetchone()
            return int(row["cnt"]) if row else 0


def increment_blocked_calls(agent_id: str) -> None:
    """Increment blocked_calls counter in agent_policies for an agent."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO agent_policies (agent_id, blocked_calls, updated_at)
                VALUES (%s, 1, NOW())
                ON CONFLICT (agent_id)
                DO UPDATE SET
                    blocked_calls = COALESCE(agent_policies.blocked_calls, 0) + 1,
                    updated_at = NOW();
                """,
                (agent_id,),
            )


def get_all_agents() -> list[dict[str, Any]]:
    """Return all known agents merged from llm_calls and agent_policies."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                WITH call_stats AS (
                    SELECT
                        agent_id,
                        COALESCE(SUM(cost_usd), 0.0)::float AS spend_usd,
                        COUNT(*)::int AS calls
                    FROM llm_calls
                    GROUP BY agent_id
                )
                SELECT
                    COALESCE(c.agent_id, p.agent_id) AS agent_id,
                    COALESCE(c.spend_usd, 0.0)::float AS spend_usd,
                    COALESCE(c.calls, 0)::int AS calls,
                    COALESCE(p.blocked_calls, 0)::int AS blocked_calls,
                    COALESCE(p.is_paused, FALSE) AS is_paused,
                    COALESCE(p.budget_limit_usd, 1.0)::float AS budget_limit_usd,
                    COALESCE(p.rate_limit_rpm, 30)::int AS rate_limit_rpm,
                    COALESCE(p.circuit_open, FALSE) AS circuit_open,
                    COALESCE(p.auto_downgrade, FALSE) AS auto_downgrade
                FROM call_stats c
                FULL OUTER JOIN agent_policies p
                  ON c.agent_id = p.agent_id
                ORDER BY spend_usd DESC, agent_id ASC;
                """
            )
            rows = cur.fetchall() or []

    return [
        {
            "agent_id": str(r["agent_id"]),
            "spend_usd": round(float(r["spend_usd"]), 6),
            "calls": int(r["calls"]),
            "blocked_calls": int(r["blocked_calls"]),
            "is_paused": bool(r["is_paused"]),
            "budget_limit_usd": float(r["budget_limit_usd"]),
            "rate_limit_rpm": int(r["rate_limit_rpm"]),
            "circuit_open": bool(r["circuit_open"]),
            "auto_downgrade": bool(r["auto_downgrade"]),
        }
        for r in rows
    ]


def upsert_policy(
    agent_id: str,
    is_paused: bool,
    budget_limit_usd: float,
    rate_limit_rpm: int,
    circuit_open: bool,
    auto_downgrade: bool,
) -> dict[str, Any]:
    """Upsert full gateway policy settings for an agent."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO agent_policies (
                    agent_id, is_paused, budget_limit_usd, rate_limit_rpm,
                    circuit_open, auto_downgrade, updated_at
                )
                VALUES (%s, %s, %s, %s, %s, %s, NOW())
                ON CONFLICT (agent_id)
                DO UPDATE SET
                    is_paused = EXCLUDED.is_paused,
                    budget_limit_usd = EXCLUDED.budget_limit_usd,
                    rate_limit_rpm = EXCLUDED.rate_limit_rpm,
                    circuit_open = EXCLUDED.circuit_open,
                    auto_downgrade = EXCLUDED.auto_downgrade,
                    updated_at = NOW();
                """,
                (
                    agent_id,
                    bool(is_paused),
                    float(budget_limit_usd),
                    int(rate_limit_rpm),
                    bool(circuit_open),
                    bool(auto_downgrade),
                ),
            )
    return {
        "agent_id": agent_id,
        "is_paused": bool(is_paused),
        "budget_limit_usd": float(budget_limit_usd),
        "rate_limit_rpm": int(rate_limit_rpm),
        "circuit_open": bool(circuit_open),
        "auto_downgrade": bool(auto_downgrade),
    }


def trip_circuit_policy(agent_id: str) -> None:
    """Open the circuit breaker for an agent."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO agent_policies (agent_id, circuit_open, auto_downgrade, updated_at)
                VALUES (%s, TRUE, FALSE, NOW())
                ON CONFLICT (agent_id)
                DO UPDATE SET circuit_open = TRUE, updated_at = NOW();
                """,
                (agent_id,),
            )


def apply_fix_policy(agent_id: str) -> None:
    """Enable auto-downgrade and reset circuit breaker for an agent."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO agent_policies (agent_id, circuit_open, auto_downgrade, updated_at)
                VALUES (%s, FALSE, TRUE, NOW())
                ON CONFLICT (agent_id)
                DO UPDATE SET
                    auto_downgrade = TRUE,
                    circuit_open = FALSE,
                    updated_at = NOW();
                """,
                (agent_id,),
            )


def reset_policy(agent_id: str) -> None:
    """Reset both auto_downgrade and circuit_open to FALSE for an agent."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO agent_policies (agent_id, circuit_open, auto_downgrade, updated_at)
                VALUES (%s, FALSE, FALSE, NOW())
                ON CONFLICT (agent_id)
                DO UPDATE SET
                    auto_downgrade = FALSE,
                    circuit_open = FALSE,
                    updated_at = NOW();
                """,
                (agent_id,),
            )


def save_report(
    agent_id: str,
    markdown: str,
    total_waste_usd: float,
    total_overspend_usd: float,
    grand_total_usd: float,
) -> int:
    """Save a generated Cost Autopsy Report and return its ID."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO reports (
                    agent_id, markdown, total_waste_usd, total_overspend_usd, grand_total_usd
                )
                VALUES (%s, %s, %s, %s, %s)
                RETURNING id;
                """,
                (
                    agent_id,
                    markdown,
                    float(total_waste_usd),
                    float(total_overspend_usd),
                    float(grand_total_usd),
                ),
            )
            row = cur.fetchone()
            return int(row["id"]) if row else 0


def get_latest_report(agent_id: str) -> Optional[dict[str, Any]]:
    """Return the most recent Cost Autopsy Report for agent_id, or None."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    id, agent_id, markdown,
                    total_waste_usd, total_overspend_usd, grand_total_usd, created_at
                FROM reports
                WHERE agent_id = %s
                ORDER BY created_at DESC, id DESC
                LIMIT 1;
                """,
                (agent_id,),
            )
            row = cur.fetchone()

    if not row:
        return None
    return {
        "id": int(row["id"]),
        "agent_id": str(row["agent_id"]),
        "markdown": str(row["markdown"]),
        "total_waste_usd": float(row["total_waste_usd"] or 0.0),
        "total_overspend_usd": float(row["total_overspend_usd"] or 0.0),
        "grand_total_usd": float(row["grand_total_usd"] or 0.0),
        "created_at": row["created_at"].isoformat() if row["created_at"] else "",
    }
