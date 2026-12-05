from typing import Any

from langgraph.graph import END, StateGraph

from agents.model_router import model_router_node
from agents.redundancy_detector import redundancy_detector_node
from agents.report_generator import report_generator_node
from agents.schemas import (
    BurnBrakeState,
    ModelRouterOutput,
    RedundancyOutput,
    ReportOutput,
)


def _route_after_node(state: BurnBrakeState) -> str:
    if state.node_error:
        return "error_handler"
    return "continue"


def error_handler_node(state: BurnBrakeState) -> dict[str, Any]:
    """Ensure every output field is populated cleanly if an upstream node failed."""
    redundancy = state.redundancy_output or RedundancyOutput(error=state.node_error)
    router = state.router_output or ModelRouterOutput(error=state.node_error)
    report = state.report_output or ReportOutput(
        markdown=(
            f"# BurnBrake Audit Partial Error (`{state.agent_id}`)\n\n"
            f"An error occurred during audit execution: `{state.node_error}`"
        ),
        total_waste_usd=redundancy.total_waste_usd,
        total_overspend_usd=router.total_overspend_usd,
        grand_total_usd=round(redundancy.total_waste_usd + router.total_overspend_usd, 6),
        error=state.node_error,
    )
    return {
        "redundancy_output": redundancy,
        "router_output": router,
        "report_output": report,
    }


def build_audit_graph():
    """Compile the 3-step BurnBrake LangGraph audit workflow."""
    workflow = StateGraph(BurnBrakeState)

    workflow.add_node("redundancy_detector", redundancy_detector_node)
    workflow.add_node("model_router", model_router_node)
    workflow.add_node("report_generator", report_generator_node)
    workflow.add_node("error_handler", error_handler_node)

    workflow.set_entry_point("redundancy_detector")

    workflow.add_conditional_edges(
        "redundancy_detector",
        _route_after_node,
        {
            "continue": "model_router",
            "error_handler": "error_handler",
        },
    )
    workflow.add_conditional_edges(
        "model_router",
        _route_after_node,
        {
            "continue": "report_generator",
            "error_handler": "error_handler",
        },
    )
    workflow.add_edge("report_generator", END)
    workflow.add_edge("error_handler", END)

    return workflow.compile()


audit_graph = build_audit_graph()
