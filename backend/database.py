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
            tokens_in, tokens_out, cost_usd, latency_ms, embedding
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::vector)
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
        int(call_data.get("latency_ms", 0)),
        vector_literal,
    )
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(query, params)
            row = cur.fetchone()
            return int(row["id"]) if row else 0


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
    """Fetch policy flags for an agent, defaulting to False/False if not present."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT agent_id, circuit_open, auto_downgrade, updated_at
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
        }
    return {
        "agent_id": str(row["agent_id"]),
        "circuit_open": bool(row["circuit_open"]),
        "auto_downgrade": bool(row["auto_downgrade"]),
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
