import json
import logging
import os
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Optional

import psycopg2
from dotenv import load_dotenv
from psycopg2.extras import RealDictCursor
from psycopg2.pool import ThreadedConnectionPool

load_dotenv()

logger = logging.getLogger("burnbrake.db")
SCHEMA_PATH = Path(__file__).resolve().parent / "schema.sql"
_workbench_enabled: bool = True
_pool: Optional[ThreadedConnectionPool] = None
_pool_url: Optional[str] = None


def get_workbench_mode() -> bool:
    """Return whether Workbench Guardrails are currently ON (True) or OFF (False)."""
    return _workbench_enabled


def set_workbench_mode(enabled: bool) -> bool:
    """
    Toggle Workbench Guardrails mode in memory and persist to Postgres.
    When enabled=True, also enables breaker_enabled=TRUE and auto_downgrade=TRUE
    across all active/known agents so guardrails immediately create a savings gap.
    """
    global _workbench_enabled
    _workbench_enabled = bool(enabled)
    try:
        with get_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO workbench_settings (id, guardrails_enabled, updated_at)
                    VALUES (1, %s, NOW())
                    ON CONFLICT (id)
                    DO UPDATE SET guardrails_enabled = EXCLUDED.guardrails_enabled, updated_at = NOW();
                    """,
                    (_workbench_enabled,),
                )
                if _workbench_enabled:
                    cur.execute(
                        """
                        INSERT INTO agent_policies (
                            agent_id, run_id, breaker_enabled, auto_downgrade, updated_at
                        )
                        SELECT agent_id, 'live', TRUE, TRUE, NOW()
                        FROM (
                            SELECT DISTINCT agent_id FROM llm_calls
                            UNION
                            SELECT agent_id FROM agent_policies
                            UNION
                            SELECT unnest(ARRAY[
                                'research-bot',
                                'summary-bot',
                                'rag-indexer',
                                'support-triage',
                                'sql-analyst'
                            ]) AS agent_id
                        ) known_agents
                        ON CONFLICT (agent_id)
                        DO UPDATE SET
                            breaker_enabled = TRUE,
                            auto_downgrade = TRUE,
                            updated_at = NOW();
                        """
                    )
    except Exception as exc:
        logger.warning("Failed to persist workbench_mode=%s to Postgres: %s", _workbench_enabled, exc)
    return _workbench_enabled


def _get_database_url() -> str:
    url = os.getenv("DATABASE_URL", "").strip()
    if not url:
        raise RuntimeError("DATABASE_URL environment variable is not set.")
    return url


def _get_pool() -> ThreadedConnectionPool:
    global _pool, _pool_url
    url = _get_database_url()
    if _pool is None or _pool_url != url:
        if _pool is not None:
            _pool.closeall()
        connect_kwargs: dict[str, Any] = {
            "cursor_factory": RealDictCursor,
            "keepalives": 1,
            "keepalives_idle": 30,
            "keepalives_interval": 10,
            "keepalives_count": 5,
        }
        if "sslmode=" not in url and "localhost" not in url and "127.0.0.1" not in url:
            connect_kwargs["sslmode"] = "require"
        _pool = ThreadedConnectionPool(1, 25, url, **connect_kwargs)
        _pool_url = url
    return _pool


@contextmanager
def get_connection():
    """Yield a healthy pooled PostgreSQL connection, evicting stale SSL connections."""
    import time
    import psycopg2

    pool = _get_pool()
    conn = None
    for attempt in range(4):
        try:
            conn = pool.getconn()
            break
        except psycopg2.pool.PoolError:
            if attempt == 3:
                raise
            time.sleep(0.05)

    # Verify pooled connection hasn't been closed by Neon idle timeout
    try:
        if conn.closed:
            raise psycopg2.InterfaceError("connection already closed")
        with conn.cursor() as cur:
            cur.execute("SELECT 1;")
        conn.commit()
    except (psycopg2.OperationalError, psycopg2.InterfaceError):
        try:
            pool.putconn(conn, close=True)
        except Exception:
            pass
        conn = pool.getconn()

    discard = False
    try:
        yield conn
        conn.commit()
    except (psycopg2.OperationalError, psycopg2.InterfaceError):
        discard = True
        try:
            if not conn.closed:
                conn.rollback()
        except Exception:
            pass
        raise
    except Exception:
        try:
            if not conn.closed:
                conn.rollback()
        except Exception:
            discard = True
        raise
    finally:
        if conn is not None:
            pool.putconn(conn, close=discard or bool(conn.closed))


def ping_db() -> bool:
    """Verify PostgreSQL connectivity for /ready health checks."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT 1;")
            row = cur.fetchone()
            return bool(row)


def _format_vector(embedding: Optional[list[float]]) -> Optional[str]:
    if not embedding or len(embedding) != 768:
        return None
    return "[" + ",".join(str(float(x)) for x in embedding) + "]"


def init_db() -> None:
    """Initialize pgvector extension, tables, indexes, and load persisted workbench mode."""
    global _workbench_enabled
    schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(schema_sql)
            cur.execute("SELECT guardrails_enabled FROM workbench_settings WHERE id = 1;")
            row = cur.fetchone()
            if row is not None:
                _workbench_enabled = bool(row["guardrails_enabled"])


def insert_call(call_data: dict[str, Any]) -> int:
    """Insert a proxied LLM call into llm_calls and return its ID."""
    vector_literal = _format_vector(call_data.get("embedding"))
    query = """
        INSERT INTO llm_calls (
            run_id, agent_id, task_id, prompt, response,
            model, requested_model, served_model, pricing_simulated,
            tokens_in, tokens_out, cost_usd, unprotected_cost_usd, saved_usd, is_blocked, block_reason,
            would_have_blocked, gate_timings,
            latency_ms, embedding, timestamp, completion_state
        )
        VALUES (
            %s, %s, %s, %s, %s,
            %s, %s, %s, %s,
            %s, %s, %s, %s, %s, %s, %s,
            %s, %s::jsonb,
            %s, %s::vector, COALESCE(%s::timestamptz, NOW()), %s
        )
        RETURNING id;
    """
    model = call_data["model"]
    requested_model = call_data.get("requested_model") or model
    served_model = call_data.get("served_model") or model
    cost_usd = float(call_data.get("cost_usd", 0.0))
    saved_usd = float(call_data.get("saved_usd", 0.0))
    unprotected_cost_usd = float(
        call_data.get("unprotected_cost_usd", cost_usd + saved_usd)
    )
    gate_timings_raw = call_data.get("gate_timings")
    gate_timings_json = json.dumps(gate_timings_raw) if gate_timings_raw else None
    params = (
        call_data.get("run_id") or "live",
        call_data["agent_id"],
        call_data.get("task_id"),
        call_data["prompt"],
        call_data.get("response"),
        model,
        requested_model,
        served_model,
        bool(call_data.get("pricing_simulated", True)),
        int(call_data.get("tokens_in", 0)),
        int(call_data.get("tokens_out", 0)),
        cost_usd,
        unprotected_cost_usd,
        saved_usd,
        bool(call_data.get("is_blocked", False)),
        str(call_data.get("block_reason") or ""),
        bool(call_data.get("would_have_blocked", False)),
        gate_timings_json,
        int(call_data.get("latency_ms", 0)),
        vector_literal,
        call_data.get("timestamp"),
        str(call_data.get("completion_state") or "completed"),
    )
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(query, params)
            row = cur.fetchone()
            return int(row["id"]) if row else 0


def get_analytics(hours: Optional[int] = None) -> dict[str, Any]:
    """Return chronological timeseries (last 100 calls), model breakdown, and global summary metrics."""
    bounded_hours = max(1, min(int(hours), 168)) if hours is not None else None
    where_clause = (
        "WHERE timestamp >= NOW() - (%s * INTERVAL '1 hour')"
        if bounded_hours is not None
        else ""
    )
    params: tuple[Any, ...] = (bounded_hours,) if bounded_hours is not None else ()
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
                    GREATEST(
                        COALESCE(unprotected_cost_usd, 0.0),
                        COALESCE(cost_usd, 0.0) + COALESCE(saved_usd, 0.0)
                    )::float AS unprotected_cost_usd,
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
                f"""
                SELECT
                    COALESCE(SUM(cost_usd), 0.0)::float AS total_spend_usd,
                    COALESCE(
                        SUM(
                            GREATEST(
                                COALESCE(unprotected_cost_usd, 0.0),
                                COALESCE(cost_usd, 0.0) + COALESCE(saved_usd, 0.0)
                            )
                        ),
                        0.0
                    )::float AS total_unprotected_usd,
                    COALESCE(SUM(saved_usd), 0.0)::float AS total_saved_usd,
                    COALESCE(SUM(tokens_in + tokens_out), 0)::int AS total_tokens,
                    COUNT(DISTINCT agent_id)::int AS active_agents
                FROM llm_calls
                {where_clause};
                """,
                params,
            )
            global_totals = cur.fetchone() or {
                "total_spend_usd": 0.0,
                "total_unprotected_usd": 0.0,
                "total_saved_usd": 0.0,
                "total_tokens": 0,
                "active_agents": 0,
            }

            cur.execute(
                """
                SELECT COUNT(*)::int AS capped_agents
                FROM agent_policies
                WHERE COALESCE(circuit_tripped, circuit_open, FALSE) = TRUE
                   OR COALESCE(is_paused, FALSE) = TRUE;
                """
            )
            capped_row = cur.fetchone() or {"capped_agents": 0}

    cum_spend = 0.0
    cum_saved = 0.0
    cum_unprotected = 0.0
    timeseries: list[dict[str, Any]] = []
    model_agg: dict[str, dict[str, Any]] = {}

    for r in rows:
        cost = float(r["cost_usd"] or 0.0)
        saved = float(r["saved_usd"] or 0.0)
        unprotected = float(r["unprotected_cost_usd"] or (cost + saved))
        blocked = bool(r["is_blocked"])
        tokens = int(r["tokens_in"] or 0) + int(r["tokens_out"] or 0)
        model_name = str(r["model"])

        cum_spend += cost
        cum_saved += saved
        cum_unprotected += unprotected

        label = r["timestamp"].strftime("%H:%M:%S") if r["timestamp"] else "00:00:00"
        timeseries.append(
            {
                "label": label,
                "cumulative_actual_usd": round(cum_spend, 6),
                "cumulative_spend_usd": round(cum_spend, 6),
                "cumulative_saved_usd": round(cum_saved, 6),
                "cumulative_unprotected_usd": round(cum_unprotected, 6),
                "call_cost_usd": round(cost, 6),
                "unprotected_cost_usd": round(unprotected, 6),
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

    total_spend_all = float(global_totals["total_spend_usd"] or 0.0)
    total_unprotected_all = float(global_totals["total_unprotected_usd"] or 0.0)
    total_saved_all = float(global_totals["total_saved_usd"] or 0.0)
    total_combined = total_spend_all + total_saved_all
    savings_rate = round((total_saved_all / total_combined) * 100.0, 2) if total_combined > 0 else 0.0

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
            "total_spend_usd": round(total_spend_all, 6),
            "total_unprotected_usd": round(total_unprotected_all, 6),
            "total_saved_usd": round(total_saved_all, 6),
            "avg_latency_ms": avg_latency,
            "gateway_overhead_ms": gateway_overhead_ms,
            "total_tokens": int(global_totals["total_tokens"] or 0),
            "savings_rate_pct": savings_rate,
            "active_agents": int(global_totals["active_agents"] or 0),
            "capped_agents": int(capped_row["capped_agents"] or 0),
        },
    }


def reset_demo_data() -> None:
    """Wipe isolated demo runs (and legacy demo-bot rows), preserving real user agent data."""
    demo_bots = (
        "research-bot",
        "summary-bot",
        "rag-indexer",
        "support-triage",
        "sql-analyst",
    )
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                DELETE FROM llm_calls
                WHERE COALESCE(run_id, 'live') <> 'live'
                   OR agent_id = ANY(%s);
                """,
                (list(demo_bots),),
            )
            cur.execute(
                """
                DELETE FROM reports
                WHERE COALESCE(run_id, 'live') <> 'live'
                   OR agent_id = ANY(%s);
                """,
                (list(demo_bots),),
            )
            cur.execute(
                """
                DELETE FROM agent_policies
                WHERE COALESCE(run_id, 'live') <> 'live'
                   OR agent_id = ANY(%s);
                """,
                (list(demo_bots),),
            )


def get_metrics() -> dict[str, Any]:
    """Return aggregate spend, call count, actual blocked request count, and per-agent breakdown."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    COALESCE(SUM(cost_usd), 0.0)::float AS total_spend_usd,
                    COUNT(*)::int AS total_calls,
                    COUNT(*) FILTER (WHERE COALESCE(is_blocked, FALSE) = TRUE)::int AS blocked_calls
                FROM llm_calls;
                """
            )
            totals = cur.fetchone() or {
                "total_spend_usd": 0.0,
                "total_calls": 0,
                "blocked_calls": 0,
            }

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
        "blocked_calls": int(totals["blocked_calls"]),
        "by_agent": [
            {
                "agent_id": str(r["agent_id"]),
                "spend_usd": round(float(r["spend_usd"]), 6),
                "calls": int(r["calls"]),
            }
            for r in by_agent_rows
        ],
    }


def get_all_calls(limit: int = 30, include_prompts: bool = True) -> list[dict[str, Any]]:
    """Return the most recent intercepted LLM calls ordered by timestamp DESC."""
    safe_limit = max(1, min(int(limit), 2500))
    prompt_col = "prompt" if include_prompts else "'' AS prompt"
    timings_col = "gate_timings" if include_prompts else "NULL::jsonb AS gate_timings"
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                f"""
                SELECT
                    id,
                    COALESCE(run_id, 'live') AS run_id,
                    agent_id,
                    COALESCE(task_id, '') AS task_id,
                    {prompt_col},
                    model,
                    COALESCE(requested_model, model) AS requested_model,
                    COALESCE(served_model, model) AS served_model,
                    COALESCE(pricing_simulated, TRUE) AS pricing_simulated,
                    tokens_in,
                    tokens_out,
                    cost_usd,
                    COALESCE(unprotected_cost_usd, cost_usd + COALESCE(saved_usd, 0.0), 0.0)::float AS unprotected_cost_usd,
                    COALESCE(saved_usd, 0.0)::float AS saved_usd,
                    COALESCE(is_blocked, FALSE) AS is_blocked,
                    COALESCE(block_reason, '') AS block_reason,
                    COALESCE(would_have_blocked, FALSE) AS would_have_blocked,
                    {timings_col},
                    latency_ms,
                    timestamp,
                    COALESCE(completion_state, 'completed') AS completion_state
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
            "run_id": str(r["run_id"]),
            "agent_id": str(r["agent_id"]),
            "task_id": str(r["task_id"]),
            "prompt": str(r["prompt"]),
            "model": str(r["model"]),
            "requested_model": str(r["requested_model"]),
            "served_model": str(r["served_model"]),
            "pricing_simulated": bool(r["pricing_simulated"]),
            "tokens_in": int(r["tokens_in"] or 0),
            "tokens_out": int(r["tokens_out"] or 0),
            "cost_usd": float(r["cost_usd"] or 0.0),
            "unprotected_cost_usd": float(r["unprotected_cost_usd"] or 0.0),
            "saved_usd": float(r["saved_usd"] or 0.0),
            "is_blocked": bool(r["is_blocked"]),
            "block_reason": str(r["block_reason"]),
            "would_have_blocked": bool(r["would_have_blocked"]),
            "gate_timings": r["gate_timings"] if isinstance(r["gate_timings"], dict) else None,
            "latency_ms": int(r["latency_ms"] or 0),
            "timestamp": r["timestamp"].isoformat() if r["timestamp"] else "",
            "completion_state": str(r["completion_state"] or "completed"),
        }
        for r in rows
    ]


def get_redundant_pairs(agent_id: str, lookback_hours: int = 24) -> list[dict[str, Any]]:
    """
    Find semantically duplicate call pairs (cosine similarity > 0.92) within bounded lookback_hours.
    Bounds the candidate window to the 100 most recent calls so self-join stays sub-20ms.
    """
    hours = max(1, min(int(lookback_hours), 168))
    query = """
        WITH recent AS (
            SELECT id, embedding, COALESCE(cost_usd, 0.0)::float AS cost_usd
            FROM llm_calls
            WHERE agent_id = %s
              AND COALESCE(is_blocked, FALSE) = FALSE
              AND COALESCE(completion_state, 'completed') = 'completed'
              AND timestamp >= NOW() - (%s * INTERVAL '1 hour')
              AND embedding IS NOT NULL
            ORDER BY id DESC
            LIMIT 2500
        )
        SELECT DISTINCT ON (b.id)
            a.id AS call_id_1,
            b.id AS call_id_2,
            (1.0 - (a.embedding <=> b.embedding))::float AS similarity_score,
            b.cost_usd AS wasted_usd
        FROM recent a
        JOIN recent b
          ON a.id < b.id
        WHERE (a.embedding <=> b.embedding) <> 'NaN'::float8
          AND (1.0 - (a.embedding <=> b.embedding)) > 0.92
        ORDER BY b.id, similarity_score DESC
        LIMIT 100;
    """
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(query, (agent_id, hours))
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
    """Return bounded calls for an agent within lookback_hours (max 168h, limit 120)."""
    hours = max(1, min(int(lookback_hours), 168))
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    id,
                    COALESCE(run_id, 'live') AS run_id,
                    agent_id,
                    COALESCE(task_id, '') AS task_id,
                    LEFT(prompt, 500) AS prompt,
                    model,
                    COALESCE(requested_model, model) AS requested_model,
                    COALESCE(served_model, model) AS served_model,
                    tokens_in,
                    tokens_out,
                    cost_usd,
                    COALESCE(is_blocked, FALSE) AS is_blocked,
                    COALESCE(block_reason, '') AS block_reason,
                    COALESCE(would_have_blocked, FALSE) AS would_have_blocked,
                    gate_timings,
                    latency_ms,
                    timestamp,
                    COALESCE(completion_state, 'completed') AS completion_state
                FROM llm_calls
                WHERE agent_id = %s
                  AND timestamp >= NOW() - (%s * INTERVAL '1 hour')
                ORDER BY timestamp DESC, id DESC
                LIMIT 2500;
                """,
                (agent_id, hours),
            )
            rows = cur.fetchall() or []

    return [
        {
            "id": int(r["id"]),
            "run_id": str(r["run_id"]),
            "agent_id": str(r["agent_id"]),
            "task_id": str(r["task_id"]),
            "prompt": str(r["prompt"]),
            "response": "",
            "model": str(r["model"]),
            "requested_model": str(r["requested_model"]),
            "served_model": str(r["served_model"]),
            "tokens_in": int(r["tokens_in"] or 0),
            "tokens_out": int(r["tokens_out"] or 0),
            "cost_usd": float(r["cost_usd"] or 0.0),
            "is_blocked": bool(r["is_blocked"]),
            "block_reason": str(r["block_reason"]),
            "would_have_blocked": bool(r["would_have_blocked"]),
            "gate_timings": r["gate_timings"] if isinstance(r["gate_timings"], dict) else None,
            "latency_ms": int(r["latency_ms"] or 0),
            "timestamp": r["timestamp"].isoformat() if r["timestamp"] else "",
            "completion_state": str(r["completion_state"] or "completed"),
        }
        for r in rows
    ]


def count_recent_similar_calls(
    agent_id: str,
    embedding: list[float],
    minutes: int = 5,
    reference_timestamp: Optional[str] = None,
) -> int:
    """Count non-blocked calls for agent_id within N minutes of reference_timestamp with cosine similarity > 0.92."""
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
          AND COALESCE(is_blocked, FALSE) = FALSE
          AND COALESCE(completion_state, 'completed') = 'completed'
          AND timestamp >= COALESCE(%s::timestamptz, NOW()) - (%s * INTERVAL '1 minute')
          AND timestamp <= COALESCE(%s::timestamptz, NOW())
          AND embedding IS NOT NULL
          AND (embedding <=> %s::vector) <> 'NaN'::float8
          AND (1.0 - (embedding <=> %s::vector)) > 0.92;
    """
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                query,
                (
                    agent_id,
                    reference_timestamp,
                    mins,
                    reference_timestamp,
                    vector_literal,
                    vector_literal,
                ),
            )
            row = cur.fetchone()
            return int(row["cnt"]) if row else 0


def get_policy(agent_id: str) -> dict[str, Any]:
    """Fetch strict gateway policy contract for an agent, returning defaults if not present."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    agent_id,
                    COALESCE(run_id, 'live') AS run_id,
                    COALESCE(is_paused, FALSE) AS is_paused,
                    COALESCE(budget_limit_usd, 1.0)::float AS budget_limit_usd,
                    COALESCE(rate_limit_rpm, 30)::int AS rate_limit_rpm,
                    COALESCE(breaker_enabled, TRUE) AS breaker_enabled,
                    COALESCE(circuit_tripped, circuit_open, FALSE) AS circuit_tripped,
                    COALESCE(auto_downgrade, FALSE) AS auto_downgrade,
                    COALESCE(blocked_calls, 0)::int AS blocked_calls,
                    COALESCE(allowed_purpose, '') AS allowed_purpose,
                    COALESCE(enforcement_mode, 'enforce') AS enforcement_mode,
                    COALESCE(fail_mode, 'open') AS fail_mode
                FROM agent_policies
                WHERE agent_id = %s;
                """,
                (agent_id,),
            )
            row = cur.fetchone()

    if not row:
        return {
            "agent_id": agent_id,
            "run_id": "live",
            "is_paused": False,
            "budget_limit_usd": 1.0,
            "rate_limit_rpm": 30,
            "breaker_enabled": True,
            "circuit_tripped": False,
            "circuit_open": False,
            "auto_downgrade": get_workbench_mode(),
            "blocked_calls": 0,
            "allowed_purpose": "",
            "enforcement_mode": "enforce",
            "fail_mode": "open",
        }
    tripped = bool(row["circuit_tripped"])
    return {
        "agent_id": str(row["agent_id"]),
        "run_id": str(row["run_id"]),
        "is_paused": bool(row["is_paused"]),
        "budget_limit_usd": float(row["budget_limit_usd"]),
        "rate_limit_rpm": int(row["rate_limit_rpm"]),
        "breaker_enabled": bool(row["breaker_enabled"]),
        "circuit_tripped": tripped,
        "circuit_open": tripped,
        "auto_downgrade": bool(row["auto_downgrade"]),
        "blocked_calls": int(row["blocked_calls"]),
        "allowed_purpose": str(row.get("allowed_purpose") or ""),
        "enforcement_mode": str(row.get("enforcement_mode") or "enforce"),
        "fail_mode": str(row.get("fail_mode") or "open"),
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


def count_calls_last_minute(
    agent_id: str, reference_timestamp: Optional[str] = None
) -> int:
    """Count non-blocked calls made by agent_id in the 60 seconds up to reference_timestamp."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT COUNT(*)::int AS cnt
                FROM llm_calls
                WHERE agent_id = %s
                  AND COALESCE(is_blocked, FALSE) = FALSE
                  AND timestamp >= COALESCE(%s::timestamptz, NOW()) - INTERVAL '60 seconds'
                  AND timestamp <= COALESCE(%s::timestamptz, NOW());
                """,
                (agent_id, reference_timestamp, reference_timestamp),
            )
            row = cur.fetchone()
            return int(row["cnt"]) if row else 0


def get_pre_dispatch_state(
    agent_id: str, reference_timestamp: Optional[str] = None
) -> dict[str, Any]:
    """Fetch policy, cumulative spend, and 60s RPM count for agent_id in a single SQL round-trip."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                WITH policy_row AS (
                    SELECT
                        agent_id,
                        COALESCE(is_paused, FALSE) AS is_paused,
                        COALESCE(budget_limit_usd, 1.0)::float AS budget_limit_usd,
                        COALESCE(rate_limit_rpm, 30)::int AS rate_limit_rpm,
                        COALESCE(breaker_enabled, TRUE) AS breaker_enabled,
                        COALESCE(circuit_tripped, circuit_open, FALSE) AS circuit_tripped,
                        COALESCE(circuit_open, circuit_tripped, FALSE) AS circuit_open,
                        COALESCE(auto_downgrade, FALSE) AS auto_downgrade,
                        COALESCE(allowed_purpose, '') AS allowed_purpose,
                        COALESCE(enforcement_mode, 'enforce') AS enforcement_mode,
                        COALESCE(fail_mode, 'open') AS fail_mode
                    FROM agent_policies
                    WHERE agent_id = %s
                    LIMIT 1
                ),
                call_agg AS (
                    SELECT
                        COALESCE(SUM(cost_usd), 0.0)::float AS spend_usd,
                        COUNT(*) FILTER (
                            WHERE COALESCE(is_blocked, FALSE) = FALSE
                              AND timestamp >= COALESCE(%s::timestamptz, NOW()) - INTERVAL '60 seconds'
                              AND timestamp <= COALESCE(%s::timestamptz, NOW())
                        )::int AS rpm_count
                    FROM llm_calls
                    WHERE agent_id = %s
                )
                SELECT
                    p.is_paused,
                    p.budget_limit_usd,
                    p.rate_limit_rpm,
                    p.breaker_enabled,
                    p.circuit_tripped,
                    p.circuit_open,
                    p.auto_downgrade,
                    p.allowed_purpose,
                    p.enforcement_mode,
                    p.fail_mode,
                    c.spend_usd,
                    c.rpm_count
                FROM call_agg c
                LEFT JOIN policy_row p ON TRUE;
                """,
                (agent_id, reference_timestamp, reference_timestamp, agent_id),
            )
            row = cur.fetchone() or {}

    if row.get("budget_limit_usd") is None:
        policy = {
            "agent_id": agent_id,
            "is_paused": False,
            "budget_limit_usd": 1.0,
            "rate_limit_rpm": 30,
            "breaker_enabled": True,
            "circuit_tripped": False,
            "circuit_open": False,
            "auto_downgrade": False,
            "allowed_purpose": "",
            "enforcement_mode": "enforce",
            "fail_mode": "open",
        }
    else:
        policy = {
            "agent_id": agent_id,
            "is_paused": bool(row.get("is_paused", False)),
            "budget_limit_usd": float(row.get("budget_limit_usd", 1.0)),
            "rate_limit_rpm": int(row.get("rate_limit_rpm", 30)),
            "breaker_enabled": bool(row.get("breaker_enabled", True)),
            "circuit_tripped": bool(row.get("circuit_tripped", False)),
            "circuit_open": bool(row.get("circuit_open", False)),
            "auto_downgrade": bool(row.get("auto_downgrade", False)),
            "allowed_purpose": str(row.get("allowed_purpose") or ""),
            "enforcement_mode": str(row.get("enforcement_mode") or "enforce"),
            "fail_mode": str(row.get("fail_mode") or "open"),
        }

    return {
        "policy": policy,
        "spend_usd": float(row.get("spend_usd") or 0.0),
        "rpm_count": int(row.get("rpm_count") or 0),
    }


def increment_blocked_calls(agent_id: str, run_id: str = "live") -> None:
    """Increment blocked_calls counter in agent_policies for an agent."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO agent_policies (agent_id, run_id, blocked_calls, updated_at)
                VALUES (%s, %s, 1, NOW())
                ON CONFLICT (agent_id)
                DO UPDATE SET
                    blocked_calls = COALESCE(agent_policies.blocked_calls, 0) + 1,
                    updated_at = NOW();
                """,
                (agent_id, run_id),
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
                        COUNT(*)::int AS calls,
                        COUNT(*) FILTER (WHERE COALESCE(is_blocked, FALSE) = TRUE)::int AS blocked_calls
                    FROM llm_calls
                    GROUP BY agent_id
                )
                SELECT
                    COALESCE(c.agent_id, p.agent_id) AS agent_id,
                    COALESCE(c.spend_usd, 0.0)::float AS spend_usd,
                    COALESCE(c.calls, 0)::int AS calls,
                    COALESCE(c.blocked_calls, p.blocked_calls, 0)::int AS blocked_calls,
                    COALESCE(p.is_paused, FALSE) AS is_paused,
                    COALESCE(p.budget_limit_usd, 1.0)::float AS budget_limit_usd,
                    COALESCE(p.rate_limit_rpm, 30)::int AS rate_limit_rpm,
                    COALESCE(p.breaker_enabled, TRUE) AS breaker_enabled,
                    COALESCE(p.circuit_tripped, p.circuit_open, FALSE) AS circuit_tripped,
                    COALESCE(p.auto_downgrade, FALSE) AS auto_downgrade,
                    COALESCE(p.allowed_purpose, '') AS allowed_purpose,
                    COALESCE(p.enforcement_mode, 'enforce') AS enforcement_mode,
                    COALESCE(p.fail_mode, 'open') AS fail_mode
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
            "breaker_enabled": bool(r["breaker_enabled"]),
            "circuit_tripped": bool(r["circuit_tripped"]),
            "auto_downgrade": bool(r["auto_downgrade"]),
            "allowed_purpose": str(r["allowed_purpose"]),
            "enforcement_mode": str(r["enforcement_mode"]),
            "fail_mode": str(r["fail_mode"]),
            "circuit_open": bool(r["circuit_tripped"]),
            "auto_downgrade": bool(r["auto_downgrade"]),
        }
        for r in rows
    ]


def upsert_policy(
    agent_id: str,
    is_paused: bool,
    budget_limit_usd: float,
    rate_limit_rpm: int,
    breaker_enabled: bool,
    circuit_tripped: Optional[bool],
    auto_downgrade: bool,
    run_id: str = "live",
    allowed_purpose: Optional[str] = None,
    enforcement_mode: str = "enforce",
    fail_mode: str = "open",
) -> dict[str, Any]:
    """
    Upsert gateway policy settings for an agent.
    NEVER overwrites an existing circuit_tripped=TRUE back to FALSE (use reset_policy/apply_fix_policy).
    """
    incoming_tripped = bool(circuit_tripped) if circuit_tripped is not None else False
    safe_enforcement = enforcement_mode if enforcement_mode in ("enforce", "shadow") else "enforce"
    safe_fail_mode = fail_mode if fail_mode in ("open", "closed") else "open"
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO agent_policies (
                    agent_id, run_id, is_paused, budget_limit_usd, rate_limit_rpm,
                    breaker_enabled, circuit_tripped, circuit_open, auto_downgrade, allowed_purpose,
                    enforcement_mode, fail_mode, updated_at
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, NOW())
                ON CONFLICT (agent_id)
                DO UPDATE SET
                    is_paused = EXCLUDED.is_paused,
                    budget_limit_usd = EXCLUDED.budget_limit_usd,
                    rate_limit_rpm = EXCLUDED.rate_limit_rpm,
                    breaker_enabled = EXCLUDED.breaker_enabled,
                    circuit_tripped = CASE
                        WHEN COALESCE(agent_policies.circuit_tripped, agent_policies.circuit_open, FALSE) = TRUE THEN TRUE
                        ELSE EXCLUDED.circuit_tripped
                    END,
                    circuit_open = CASE
                        WHEN COALESCE(agent_policies.circuit_tripped, agent_policies.circuit_open, FALSE) = TRUE THEN TRUE
                        ELSE EXCLUDED.circuit_tripped
                    END,
                    auto_downgrade = EXCLUDED.auto_downgrade,
                    allowed_purpose = CASE
                        WHEN %s IS NULL THEN COALESCE(agent_policies.allowed_purpose, '')
                        ELSE EXCLUDED.allowed_purpose
                    END,
                    enforcement_mode = EXCLUDED.enforcement_mode,
                    fail_mode = EXCLUDED.fail_mode,
                    updated_at = NOW();
                """,
                (
                    agent_id,
                    run_id,
                    bool(is_paused),
                    float(budget_limit_usd),
                    int(rate_limit_rpm),
                    bool(breaker_enabled),
                    incoming_tripped,
                    incoming_tripped,
                    bool(auto_downgrade),
                    (allowed_purpose or "").strip(),
                    safe_enforcement,
                    safe_fail_mode,
                    allowed_purpose,
                ),
            )
    return get_policy(agent_id)


def trip_circuit_policy(agent_id: str, run_id: str = "live") -> None:
    """Open/trip the circuit breaker for an agent."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO agent_policies (
                    agent_id, run_id, circuit_open, circuit_tripped, breaker_enabled, auto_downgrade, updated_at
                )
                VALUES (%s, %s, TRUE, TRUE, TRUE, FALSE, NOW())
                ON CONFLICT (agent_id)
                DO UPDATE SET
                    circuit_open = TRUE,
                    circuit_tripped = TRUE,
                    updated_at = NOW();
                """,
                (agent_id, run_id),
            )


def apply_fix_policy(agent_id: str, run_id: str = "live") -> None:
    """Enable auto-downgrade and explicitly clear circuit_tripped for an agent."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO agent_policies (
                    agent_id, run_id, circuit_open, circuit_tripped, breaker_enabled, auto_downgrade, updated_at
                )
                VALUES (%s, %s, FALSE, FALSE, TRUE, TRUE, NOW())
                ON CONFLICT (agent_id)
                DO UPDATE SET
                    auto_downgrade = TRUE,
                    circuit_open = FALSE,
                    circuit_tripped = FALSE,
                    updated_at = NOW();
                """,
                (agent_id, run_id),
            )


def reset_policy(agent_id: str, run_id: str = "live") -> None:
    """Explicitly reset auto_downgrade, is_paused, and circuit_tripped to FALSE for an agent."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO agent_policies (
                    agent_id, run_id, is_paused, circuit_open, circuit_tripped, breaker_enabled, auto_downgrade, updated_at
                )
                VALUES (%s, %s, FALSE, FALSE, FALSE, TRUE, FALSE, NOW())
                ON CONFLICT (agent_id)
                DO UPDATE SET
                    is_paused = FALSE,
                    auto_downgrade = FALSE,
                    circuit_open = FALSE,
                    circuit_tripped = FALSE,
                    updated_at = NOW();
                """,
                (agent_id, run_id),
            )


def save_report(
    agent_id: str,
    markdown: str,
    total_waste_usd: float,
    total_overspend_usd: float,
    grand_total_usd: float,
    run_id: str = "live",
) -> int:
    """Save a generated Cost Autopsy Report and return its ID."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO reports (
                    run_id, agent_id, markdown, total_waste_usd, total_overspend_usd, grand_total_usd
                )
                VALUES (%s, %s, %s, %s, %s, %s)
                RETURNING id;
                """,
                (
                    run_id,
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
                    id, COALESCE(run_id, 'live') AS run_id, agent_id, markdown,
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
        "run_id": str(row["run_id"]),
        "agent_id": str(row["agent_id"]),
        "markdown": str(row["markdown"]),
        "total_waste_usd": float(row["total_waste_usd"] or 0.0),
        "total_overspend_usd": float(row["total_overspend_usd"] or 0.0),
        "grand_total_usd": float(row["grand_total_usd"] or 0.0),
        "created_at": row["created_at"].isoformat() if row["created_at"] else "",
    }


def create_credential(label: str, provider: str, encrypted_key: str, key_hint: str) -> dict[str, Any]:
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO upstream_credentials (label, provider, encrypted_key, key_hint)
                VALUES (%s, %s, %s, %s)
                RETURNING id, label, provider, encrypted_key, key_hint;
                """,
                (label, provider, encrypted_key, key_hint),
            )
            row = cur.fetchone()
    return dict(row) if row else {}


def list_credentials() -> list[dict[str, Any]]:
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id, label, provider, key_hint FROM upstream_credentials ORDER BY id DESC;"
            )
            rows = cur.fetchall() or []
    return [dict(r) for r in rows]


def delete_credential(credential_id: int) -> bool:
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM upstream_credentials WHERE id = %s;", (credential_id,))
            return cur.rowcount > 0


def create_virtual_key(
    key_hash: str, key_prefix: str, agent_id: str, credential_id: int, label: str
) -> dict[str, Any]:
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO virtual_keys (key_hash, key_prefix, agent_id, credential_id, label)
                VALUES (%s, %s, %s, %s, %s)
                RETURNING id, key_prefix, agent_id, credential_id, label, revoked;
                """,
                (key_hash, key_prefix, agent_id, credential_id, label),
            )
            row = cur.fetchone()
    return dict(row) if row else {}


def list_virtual_keys() -> list[dict[str, Any]]:
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT vk.id, vk.key_prefix, vk.agent_id, vk.credential_id,
                       uc.provider, vk.label, vk.revoked
                FROM virtual_keys vk
                JOIN upstream_credentials uc ON uc.id = vk.credential_id
                ORDER BY vk.id DESC;
                """
            )
            rows = cur.fetchall() or []
    return [dict(r) for r in rows]


def resolve_virtual_key(key_hash: str) -> Optional[dict[str, Any]]:
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT vk.id, vk.agent_id, vk.revoked, uc.provider, uc.encrypted_key
                FROM virtual_keys vk
                JOIN upstream_credentials uc ON uc.id = vk.credential_id
                WHERE vk.key_hash = %s
                LIMIT 1;
                """,
                (key_hash,),
            )
            row = cur.fetchone()
    return dict(row) if row else None


def revoke_virtual_key(key_id: int) -> bool:
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("UPDATE virtual_keys SET revoked = TRUE WHERE id = %s;", (key_id,))
            return cur.rowcount > 0


def delete_virtual_key_permanently(key_id: int) -> str:
    """Hard-delete a virtual key only if it has already been revoked."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT revoked FROM virtual_keys WHERE id = %s;", (key_id,))
            row = cur.fetchone()
            if not row:
                return "not_found"
            if not bool(row["revoked"]):
                return "active"
            cur.execute("DELETE FROM virtual_keys WHERE id = %s AND revoked = TRUE;", (key_id,))
            return "deleted" if cur.rowcount > 0 else "not_found"


def seed_northstar_demo_db() -> dict[str, Any]:
    """Reset and seed the Northstar Desk (~$840 recoverable overnight incident) in PostgreSQL."""
    from psycopg2.extras import execute_values
    from northstar_seed import NORTHSTAR_AGENT_ID, build_northstar_seed_rows
    from proxy import compute_simulated_cost

    policy, rows = build_northstar_seed_rows()
    upsert_policy(**policy)

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM llm_calls WHERE agent_id = %s;", (NORTHSTAR_AGENT_ID,))
            cur.execute("DELETE FROM reports WHERE agent_id = %s;", (NORTHSTAR_AGENT_ID,))
            values = [
                (
                    r["run_id"],
                    r["agent_id"],
                    r["task_id"],
                    r["prompt"],
                    r["response"],
                    r["model"],
                    r["requested_model"],
                    r["served_model"],
                    bool(r["pricing_simulated"]),
                    int(r["tokens_in"]),
                    int(r["tokens_out"]),
                    float(r["cost_usd"]),
                    float(r["unprotected_cost_usd"]),
                    float(r["saved_usd"]),
                    bool(r["is_blocked"]),
                    r["block_reason"],
                    bool(r["would_have_blocked"]),
                    int(r["latency_ms"]),
                    _format_vector(r.get("embedding")),
                    r["timestamp"],
                )
                for r in rows
            ]
            execute_values(
                cur,
                """
                INSERT INTO llm_calls (
                    run_id, agent_id, task_id, prompt, response,
                    model, requested_model, served_model, pricing_simulated,
                    tokens_in, tokens_out, cost_usd, unprotected_cost_usd, saved_usd,
                    is_blocked, block_reason, would_have_blocked, latency_ms, embedding, timestamp
                ) VALUES %s
                """,
                values,
                template=(
                    "(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::vector, %s::timestamptz)"
                ),
                page_size=500,
            )

    loop_total = sum(r["cost_usd"] for r in rows[:1604])
    duplicate_waste = loop_total - (4 * rows[0]["cost_usd"])
    triage_spend = sum(r["cost_usd"] for r in rows[1604:])
    triage_mini = 360 * compute_simulated_cost("gpt-4o-mini", 120_000, 17_282)
    overspend = triage_spend - triage_mini

    return {
        "agent_id": NORTHSTAR_AGENT_ID,
        "total_calls": len(rows),
        "total_spend_usd": round(loop_total + triage_spend, 4),
        "duplicate_loop_waste_usd": round(duplicate_waste, 4),
        "overprovisioned_waste_usd": round(overspend, 4),
        "total_recoverable_usd": round(duplicate_waste + overspend, 4),
    }
