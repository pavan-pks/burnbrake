import os

os.environ.setdefault("LITELLM_LOCAL_MODEL_COST_MAP", "True")

from contextlib import asynccontextmanager
from typing import Literal, Optional

import litellm
from dotenv import load_dotenv
from fastapi import BackgroundTasks, Body, Depends, FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

litellm.drop_params = True

from agents.schemas import BurnBrakeState
from database import (
    apply_fix_policy,
    get_all_agents,
    get_all_calls,
    get_analytics,
    get_latest_report,
    get_metrics,
    init_db,
    reset_demo_data,
    reset_policy,
    upsert_policy,
)
from graph import audit_graph
from proxy import router as proxy_router
from victim_agent import run_victim_simulation

load_dotenv()


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield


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
    if expected and x_operator_key != expected:
        raise HTTPException(status_code=401, detail="Invalid or missing X-Operator-Key")


class AuditRequest(BaseModel):
    agent_id: str
    lookback_hours: int = 24


class DemoTriggerRequest(BaseModel):
    speed: Literal["1x", "120x", "Instant"] = "Instant"


class PolicyUpdateRequest(BaseModel):
    is_paused: bool = False
    budget_limit_usd: float = 1.0
    rate_limit_rpm: int = 30
    breaker_enabled: bool = True
    circuit_tripped: Optional[bool] = None
    auto_downgrade: bool = False


@app.get("/")
def health_check():
    return {"status": "online", "service": "BurnBrake"}


@app.get("/api/metrics")
def api_metrics():
    return get_metrics()


@app.get("/api/calls")
def api_calls(limit: int = Query(default=30, ge=1, le=200)):
    return get_all_calls(limit=limit)


@app.get("/api/agents")
def api_agents():
    return get_all_agents()


@app.get("/api/analytics")
def api_analytics():
    return get_analytics()


@app.post("/api/demo/trigger", dependencies=[Depends(require_operator_key)])
async def api_demo_trigger(
    body: Optional[DemoTriggerRequest] = Body(default=None),
):
    speed = body.speed if body else "Instant"
    return await run_victim_simulation(speed=speed)


@app.post("/api/demo/reset", dependencies=[Depends(require_operator_key)])
def api_demo_reset():
    reset_demo_data()
    return {"status": "reset"}


@app.post("/api/audit")
def api_audit(body: AuditRequest):
    initial_state = BurnBrakeState(
        agent_id=body.agent_id,
        lookback_hours=body.lookback_hours,
    )
    result = audit_graph.invoke(initial_state)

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
    }


@app.get("/api/report/{agent_id}")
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
    )
    return {"status": "updated", **updated}


@app.post("/api/policies/{agent_id}/apply", dependencies=[Depends(require_operator_key)])
def api_apply_policy(agent_id: str):
    apply_fix_policy(agent_id)
    return {"status": "applied", "agent_id": agent_id}


@app.post("/api/policies/{agent_id}/reset", dependencies=[Depends(require_operator_key)])
def api_reset_policy(agent_id: str):
    reset_policy(agent_id)
    return {"status": "reset", "agent_id": agent_id}
