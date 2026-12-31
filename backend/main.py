import asyncio
import hmac
import os
import time
from datetime import datetime, timezone

os.environ.setdefault("LITELLM_LOCAL_MODEL_COST_MAP", "True")

from contextlib import asynccontextmanager
from typing import Optional

import litellm
from dotenv import load_dotenv
from fastapi import Body, Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

litellm.drop_params = True

from database import (
    apply_fix_policy,
    get_all_agents,
    get_all_calls,
    get_analytics,
    get_latest_report,
    get_metrics,
    get_workbench_mode,
    init_db,
    ping_db,
    reset_demo_data,
    reset_policy,
    seed_northstar_demo_db,
    set_workbench_mode,
    upsert_policy,
)
from events import broker
from proxy import _reservations, router as proxy_router
from victim_agent import (
    get_continuous_status,
    run_victim_simulation,
    start_continuous_simulation,
    stop_continuous_simulation,
)

load_dotenv()


async def _reservation_sweeper_loop() -> None:
    while True:
        await asyncio.sleep(15.0)
        try:
            _reservations.sweep_expired()
        except Exception as exc:
            logging.getLogger("burnbrake.main").warning("Reservation sweep failed: %s", exc)


@asynccontextmanager
async def lifespan(_: FastAPI):
    broker.set_loop(asyncio.get_running_loop())
    init_db()
    sweeper_task = asyncio.create_task(_reservation_sweeper_loop())
    try:
        yield
    finally:
        sweeper_task.cancel()
        try:
            await sweeper_task
        except asyncio.CancelledError:
            pass


app = FastAPI(title="BurnBrake API", lifespan=lifespan)

raw_origins = os.getenv("ALLOWED_ORIGINS", "*").strip()
allowed_origins = (
    ["*"]
    if raw_origins == "*"
    else [origin.strip() for origin in raw_origins.split(",") if origin.strip()]
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(proxy_router)


def require_operator_key(
    x_operator_key: Optional[str] = Header(default=None, alias="X-Operator-Key")
) -> None:
    expected = os.getenv("OPERATOR_API_KEY", "").strip()
    if expected and not hmac.compare_digest(x_operator_key or "", expected):
        raise HTTPException(status_code=401, detail="Invalid or missing X-Operator-Key")


class AuditRequest(BaseModel):
    agent_id: str = Field(min_length=1, max_length=128)
    lookback_hours: int = Field(default=24, ge=1, le=168)


class InvestigateRequest(BaseModel):
    agent_id: str = Field(min_length=1, max_length=128)
    window_minutes: int = Field(default=60, ge=1, le=1440)
    thread_id: Optional[str] = Field(default=None, max_length=128)


class ApproveRequest(BaseModel):
    thread_id: str = Field(min_length=1, max_length=128)
    approved: bool
    feedback: str = Field(default="", max_length=500)


class DemoTriggerRequest(BaseModel):
    speed: str = Field(default="Instant", max_length=16)


class WorkbenchModeRequest(BaseModel):
    enabled: bool


class PolicyUpdateRequest(BaseModel):
    is_paused: bool = False
    budget_limit_usd: float = Field(default=1.0, gt=0.0, le=100000.0)
    rate_limit_rpm: int = Field(default=30, ge=1, le=10000)
    breaker_enabled: bool = True
    circuit_tripped: Optional[bool] = None
    auto_downgrade: bool = False
    allowed_purpose: Optional[str] = Field(default=None, max_length=500)
    enforcement_mode: str = Field(default="enforce", pattern="^(enforce|shadow)$")
    fail_mode: str = Field(default="open", pattern="^(open|closed)$")


@app.get("/")
def health_check():
    return {"status": "online", "service": "BurnBrake"}


@app.get("/ready")
def readiness_check():
    try:
        if ping_db():
            return {"status": "ready", "db": "ok"}
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Database unavailable: {exc}") from exc
    raise HTTPException(status_code=503, detail="Database readiness check failed")


@app.get("/api/stream")
async def api_stream(request: Request):
    """Server-Sent Events stream for real-time telemetry, blocks, and mode changes."""
    queue = broker.subscribe()

    async def event_generator():
        try:
            yield ": connected\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    data = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield f"data: {data}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            broker.unsubscribe(queue)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/api/workbench/mode")
def api_get_workbench_mode():
    return {"enabled": get_workbench_mode()}


@app.post("/api/workbench/mode", dependencies=[Depends(require_operator_key)])
def api_set_workbench_mode(body: WorkbenchModeRequest):
    enabled = set_workbench_mode(body.enabled)
    broker.publish(
        {
            "type": "mode_changed",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "agent_id": "workbench",
            "requested_model": "",
            "served_model": "",
            "actual_cost_usd": 0.0,
            "unprotected_cost_usd": 0.0,
            "saved_usd": 0.0,
            "status": "mode_changed",
            "reason": "Guardrails ON (Protected)" if enabled else "Guardrails OFF (Unprotected Bleed)",
            "log_line": (
                "MODE — Workbench Guardrails: ON (Protected)"
                if enabled
                else "MODE — Workbench Guardrails: OFF (Raw Unprotected Bleed)"
            ),
            "workbench_enabled": enabled,
        }
    )
    return {"enabled": enabled}


@app.get("/api/metrics")
def api_metrics():
    return get_metrics()


@app.get("/api/calls", dependencies=[Depends(require_operator_key)])
def api_calls(
    limit: int = Query(default=30, ge=1, le=200),
    include_prompts: bool = Query(default=True),
):
    return get_all_calls(limit=limit, include_prompts=include_prompts)


@app.get("/api/agents")
def api_agents():
    return get_all_agents()


@app.get("/api/analytics")
def api_analytics(hours: Optional[int] = Query(default=None, ge=1, le=168)):
    return get_analytics() if hours is None else get_analytics(hours=hours)


@app.get("/api/reservations", dependencies=[Depends(require_operator_key)])
def api_reservations():
    return _reservations.snapshot()


@app.get("/api/projections")
def api_projections():
    from projections import compute_spend_projection

    calls = get_all_calls(limit=200)
    agents = get_all_agents()
    total_cap = sum(float(a.get("budget_limit_usd") or 0.0) for a in agents)
    fleet = compute_spend_projection(calls, budget_limit_usd=total_cap)

    by_agent: dict[str, dict[str, Any]] = {}
    for agent in agents:
        aid = str(agent["agent_id"])
        agent_calls = [c for c in calls if str(c.get("agent_id")) == aid]
        by_agent[aid] = compute_spend_projection(
            agent_calls,
            budget_limit_usd=float(agent.get("budget_limit_usd") or 0.0),
        )
    return {"fleet": fleet, "by_agent": by_agent}


@app.post("/api/demo/trigger", dependencies=[Depends(require_operator_key)])
async def api_demo_trigger(
    speed: Optional[str] = Query(default=None),
    body: Optional[DemoTriggerRequest] = Body(default=None),
):
    chosen_speed = speed or (body.speed if body else "Instant")
    return await run_victim_simulation(speed=chosen_speed)


@app.get("/api/demo/stream/status")
def api_demo_stream_status():
    return get_continuous_status()


@app.post("/api/demo/stream/start", dependencies=[Depends(require_operator_key)])
async def api_demo_stream_start(
    speed: Optional[str] = Query(default="1x"),
    body: Optional[DemoTriggerRequest] = Body(default=None),
):
    chosen_speed = speed or (body.speed if body else "1x")
    status = start_continuous_simulation(speed=chosen_speed)
    broker.publish(
        {
            "type": "mode_changed",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "agent_id": "simulator",
            "requested_model": "",
            "served_model": "",
            "actual_cost_usd": 0.0,
            "unprotected_cost_usd": 0.0,
            "saved_usd": 0.0,
            "status": "mode_changed",
            "reason": f"Continuous simulation started ({chosen_speed})",
            "log_line": f"STREAM START — Continuous multi-agent traffic ({chosen_speed})",
            "workbench_enabled": get_workbench_mode(),
            "continuous_running": True,
        }
    )
    return status


@app.post("/api/demo/stream/stop", dependencies=[Depends(require_operator_key)])
async def api_demo_stream_stop():
    status = await stop_continuous_simulation()
    broker.publish(
        {
            "type": "mode_changed",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "agent_id": "simulator",
            "requested_model": "",
            "served_model": "",
            "actual_cost_usd": 0.0,
            "unprotected_cost_usd": 0.0,
            "saved_usd": 0.0,
            "status": "mode_changed",
            "reason": "Continuous simulation stopped",
            "log_line": "STREAM STOP — Continuous simulation paused by operator",
            "workbench_enabled": get_workbench_mode(),
            "continuous_running": False,
        }
    )
    return status


@app.post("/api/demo/seed-northstar", dependencies=[Depends(require_operator_key)])
async def api_demo_seed_northstar():
    summary = seed_northstar_demo_db()
    broker.publish(
        {
            "type": "seed",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "agent_id": summary["agent_id"],
            "requested_model": "claude-3-5-sonnet",
            "served_model": "claude-3-5-sonnet",
            "actual_cost_usd": summary["total_spend_usd"],
            "unprotected_cost_usd": summary["total_spend_usd"],
            "saved_usd": 0.0,
            "status": "seeded",
            "reason": "Northstar overnight incident seeded",
            "log_line": (
                f"SEED — {summary['agent_id']} ({summary['total_calls']} calls, "
                f"${summary['total_recoverable_usd']:.2f} recoverable)"
            ),
            "workbench_enabled": get_workbench_mode(),
        }
    )
    return summary


@app.post("/api/demo/reset", dependencies=[Depends(require_operator_key)])
async def api_demo_reset():
    await stop_continuous_simulation()
    reset_demo_data()
    broker.publish(
        {
            "type": "reset",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "agent_id": "system",
            "requested_model": "",
            "served_model": "",
            "actual_cost_usd": 0.0,
            "unprotected_cost_usd": 0.0,
            "saved_usd": 0.0,
            "status": "reset",
            "reason": "Demo telemetry cleared",
            "log_line": "RESET — Cleared demo telemetry and reports",
            "workbench_enabled": get_workbench_mode(),
            "continuous_running": False,
        }
    )
    return {"status": "reset"}


@app.post("/agents/investigate", dependencies=[Depends(require_operator_key)])
def api_agents_investigate(body: InvestigateRequest):
    from agents.governance_graph import investigate_incident

    return investigate_incident(
        agent_id=body.agent_id,
        window_minutes=body.window_minutes,
        thread_id=body.thread_id,
    )


@app.post("/agents/approve", dependencies=[Depends(require_operator_key)])
def api_agents_approve(body: ApproveRequest):
    from agents.governance_graph import approve_incident

    return approve_incident(
        thread_id=body.thread_id,
        approved=body.approved,
        feedback=body.feedback,
    )


@app.post("/api/audit", dependencies=[Depends(require_operator_key)])
def api_audit(body: AuditRequest):
    from agents.schemas import BurnBrakeState
    from graph import audit_graph

    started = time.perf_counter()
    initial_state = BurnBrakeState(
        agent_id=body.agent_id,
        lookback_hours=body.lookback_hours,
    )
    result = audit_graph.invoke(initial_state)
    total_ms = round((time.perf_counter() - started) * 1000.0, 2)

    redundancy_out = result.get("redundancy_output")
    router_out = result.get("router_output")
    report_out = result.get("report_output")

    r_dump = redundancy_out.model_dump() if redundancy_out else {"error": None}
    m_dump = router_out.model_dump() if router_out else {"error": None}
    rep_dump = report_out.model_dump() if report_out else {"error": None}

    return {
        "redundancy_output": r_dump,
        "router_output": m_dump,
        "report_output": rep_dump,
        "errors": {
            "redundancy_detector": r_dump.get("error"),
            "model_router": m_dump.get("error"),
            "report_generator": rep_dump.get("error"),
        },
        "trace": {
            "total_ms": total_ms,
            "nodes": [
                {"node": "redundancy_detector", "status": "error" if r_dump.get("error") else "ok", "error": r_dump.get("error")},
                {"node": "model_router", "status": "error" if m_dump.get("error") else "ok", "error": m_dump.get("error")},
                {"node": "report_generator", "status": "error" if rep_dump.get("error") else "ok", "error": rep_dump.get("error")},
            ],
        },
    }


@app.get("/api/report/{agent_id}", dependencies=[Depends(require_operator_key)])
def api_get_report(agent_id: str):
    report = get_latest_report(agent_id)
    if not report:
        raise HTTPException(
            status_code=404,
            detail=f"No audit report found for agent '{agent_id}'. Run POST /api/audit first.",
        )
    return report


@app.put("/api/policies/{agent_id}", dependencies=[Depends(require_operator_key)])
def api_put_policy(agent_id: str, body: PolicyUpdateRequest):
    updated = upsert_policy(
        agent_id=agent_id,
        is_paused=body.is_paused,
        budget_limit_usd=body.budget_limit_usd,
        rate_limit_rpm=body.rate_limit_rpm,
        breaker_enabled=body.breaker_enabled,
        circuit_tripped=body.circuit_tripped,
        auto_downgrade=body.auto_downgrade,
        allowed_purpose=body.allowed_purpose,
        enforcement_mode=body.enforcement_mode,
        fail_mode=body.fail_mode,
    )
    broker.publish(
        {
            "type": "mode_changed",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "agent_id": agent_id,
            "requested_model": "",
            "served_model": "",
            "actual_cost_usd": 0.0,
            "unprotected_cost_usd": 0.0,
            "saved_usd": 0.0,
            "status": "mode_changed",
            "reason": "Policy updated",
            "log_line": f"POLICY — Updated {agent_id} (budget=${body.budget_limit_usd:.2f}, rpm={body.rate_limit_rpm}, downgrade={body.auto_downgrade})",
            "workbench_enabled": get_workbench_mode(),
        }
    )
    return {"status": "updated", **updated}


@app.post("/api/policies/{agent_id}/apply", dependencies=[Depends(require_operator_key)])
def api_apply_policy(agent_id: str):
    apply_fix_policy(agent_id)
    broker.publish(
        {
            "type": "mode_changed",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "agent_id": agent_id,
            "requested_model": "",
            "served_model": "",
            "actual_cost_usd": 0.0,
            "unprotected_cost_usd": 0.0,
            "saved_usd": 0.0,
            "status": "mode_changed",
            "reason": "Auto-downgrade enabled & breaker reset",
            "log_line": f"POLICY — Applied fix policy to {agent_id} (auto_downgrade=ON)",
            "workbench_enabled": get_workbench_mode(),
        }
    )
    return {"status": "applied", "agent_id": agent_id}


@app.post("/api/policies/{agent_id}/reset", dependencies=[Depends(require_operator_key)])
def api_reset_policy(agent_id: str):
    reset_policy(agent_id)
    broker.publish(
        {
            "type": "mode_changed",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "agent_id": agent_id,
            "requested_model": "",
            "served_model": "",
            "actual_cost_usd": 0.0,
            "unprotected_cost_usd": 0.0,
            "saved_usd": 0.0,
            "status": "mode_changed",
            "reason": "Policy reset",
            "log_line": f"POLICY — Reset {agent_id} policies to default",
            "workbench_enabled": get_workbench_mode(),
        }
    )
    return {"status": "reset", "agent_id": agent_id}


class CredentialCreateRequest(BaseModel):
    label: str = Field(..., min_length=1, max_length=100)
    provider: str = Field(..., min_length=2, max_length=40)
    api_key: str = Field(..., min_length=4, max_length=500)


class VirtualKeyCreateRequest(BaseModel):
    agent_id: str = Field(..., min_length=1, max_length=100)
    credential_id: int = Field(..., ge=1)
    label: str = Field(default="", max_length=100)


@app.get("/api/credentials", dependencies=[Depends(require_operator_key)])
def api_list_credentials():
    from vault import list_credentials

    return {"credentials": list_credentials()}


@app.post("/api/credentials", dependencies=[Depends(require_operator_key)])
def api_create_credential(body: CredentialCreateRequest):
    from vault import create_credential

    return create_credential(body.label, body.provider, body.api_key)


@app.delete("/api/credentials/{credential_id}", dependencies=[Depends(require_operator_key)])
def api_delete_credential(credential_id: int):
    from vault import delete_credential

    if not delete_credential(credential_id):
        raise HTTPException(status_code=404, detail="Credential not found")
    return {"status": "deleted", "id": credential_id}


@app.get("/api/keys", dependencies=[Depends(require_operator_key)])
def api_list_virtual_keys():
    from vault import list_virtual_keys

    return {"keys": list_virtual_keys()}


@app.post("/api/keys", dependencies=[Depends(require_operator_key)])
def api_create_virtual_key(body: VirtualKeyCreateRequest):
    from vault import issue_virtual_key

    try:
        return issue_virtual_key(body.agent_id, body.credential_id, body.label)
    except Exception as exc:
        if "foreign key" in str(exc).lower() or "virtual_keys_credential_id_fkey" in str(exc).lower():
            raise HTTPException(status_code=404, detail="Referenced credential_id not found") from exc
        raise


@app.delete("/api/keys/{key_id}", dependencies=[Depends(require_operator_key)])
def api_revoke_virtual_key(key_id: int, permanent: bool = False):
    from vault import delete_virtual_key_permanently, revoke_virtual_key

    if permanent:
        outcome = delete_virtual_key_permanently(key_id)
        if outcome == "not_found":
            raise HTTPException(status_code=404, detail="Virtual key not found")
        if outcome == "active":
            raise HTTPException(
                status_code=400,
                detail="Only revoked virtual keys can be deleted permanently",
            )
        return {"status": "deleted", "id": key_id}

    if not revoke_virtual_key(key_id):
        raise HTTPException(status_code=404, detail="Virtual key not found")
    return {"status": "revoked", "id": key_id}
