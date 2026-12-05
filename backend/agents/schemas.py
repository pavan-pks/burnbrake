from typing import Optional
from pydantic import BaseModel, Field


class RedundancyFlag(BaseModel):
    call_id_1: int
    call_id_2: int
    similarity_score: float
    wasted_usd: float
    root_cause: str
    recommendation: str


class RedundancyOutput(BaseModel):
    flags: list[RedundancyFlag] = Field(default_factory=list)
    total_waste_usd: float = 0.0
    bloat_flags_count: int = 0
    error: Optional[str] = None


class ModelRouterFlag(BaseModel):
    call_id: int
    prompt_preview: str
    complexity_score: int = Field(ge=1, le=10)
    model_used: str
    cost_actual_usd: float
    cost_mini_usd: float
    overspend_usd: float
    recommendation: str


class ModelRouterOutput(BaseModel):
    flags: list[ModelRouterFlag] = Field(default_factory=list)
    total_overspend_usd: float = 0.0
    error: Optional[str] = None


class ReportOutput(BaseModel):
    markdown: str = ""
    total_waste_usd: float = 0.0
    total_overspend_usd: float = 0.0
    grand_total_usd: float = 0.0
    error: Optional[str] = None


class BurnBrakeState(BaseModel):
    agent_id: str
    lookback_hours: int = 24
    redundancy_output: Optional[RedundancyOutput] = None
    router_output: Optional[ModelRouterOutput] = None
    report_output: Optional[ReportOutput] = None
    node_error: Optional[str] = None
    retry_count: int = 0
