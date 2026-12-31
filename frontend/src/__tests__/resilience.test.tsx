import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import GovernanceGraphCanvas from "@/components/GovernanceGraphCanvas";
import Audit from "@/pages/Audit";

describe("BurnBrake frontend resilience", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders GovernanceGraphCanvas safely with partial or empty trace data", () => {
    const { rerender } = render(
      <GovernanceGraphCanvas
        agentId="new-agent"
        auditDone={false}
        govResult={null}
        running={false}
      />,
    );
    expect(screen.getByLabelText("Closed-loop LangGraph architecture canvas")).toBeInTheDocument();

    rerender(
      <GovernanceGraphCanvas
        agentId="new-agent"
        auditDone={true}
        govResult={{
          thread_id: "gov-partial-1",
          agent_id: "new-agent",
          severity: "healthy",
          nodes_visited: ["triage_supervisor"],
          tool_calls: [],
          verifier_retries: 0,
          proposal: null,
          rejected_signatures: [],
          interrupted: false,
          approved: null,
          resolution_status: "healthy_noop",
          summary: "Healthy",
        }}
        running={false}
      />,
    );
    expect(screen.getByText("Triage Supervisor")).toBeInTheDocument();
    expect(screen.getByText("Human Approval")).toBeInTheDocument();
  });

  it("disables Approve and Reject buttons while approval request is in flight", async () => {
    let resolveApprove!: (val: Response) => void;
    const approvePromise = new Promise<Response>((resolve) => {
      resolveApprove = resolve;
    });
    let approveCalls = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/agents")) {
        return new Response(
          JSON.stringify({
            agents: [
              {
                agent_id: "hitl-bot",
                budget_limit_usd: 5,
                rate_limit_rpm: 30,
                is_paused: false,
                breaker_enabled: true,
                circuit_tripped: false,
                auto_downgrade: false,
                allowed_purpose: "",
                spend_usd: 0.4,
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/audit")) {
        return new Response(
          JSON.stringify({
            redundancy_output: { flags: [], total_waste_usd: 0.1, bloat_flags_count: 0 },
            router_output: { flags: [], total_overspend_usd: 0.05 },
            report_output: { markdown: "## Brief", total_waste_usd: 0.1, total_overspend_usd: 0.05, grand_total_usd: 0.15 },
            trace: { total_ms: 18.2, nodes: [] },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/agents/investigate")) {
        return new Response(
          JSON.stringify({
            thread_id: "gov-hitl-1",
            agent_id: "hitl-bot",
            severity: "loop_storm",
            nodes_visited: ["triage_supervisor", "forensics_agent", "policy_simulator_agent", "verifier_node"],
            tool_calls: [],
            verifier_retries: 0,
            proposal: {
              agent_id: "hitl-bot",
              patch_type: "budget_cap",
              proposed_budget_cap_usd: 1.5,
              estimated_savings_usd: 0.15,
              estimated_false_blocks: 0,
              rationale: "Tighten cap to $1.50",
              signature: "budget_cap:hitl-bot:1.5",
            },
            rejected_signatures: [],
            interrupted: true,
            approved: null,
            resolution_status: "interrupted",
            summary: "Loop storm.",
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/agents/approve")) {
        approveCalls += 1;
        return approvePromise;
      }
      return new Response(JSON.stringify({ detail: "Not found" }), { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter initialEntries={["/audit"]}>
        <Audit />
      </MemoryRouter>,
    );

    const runBtn = await screen.findByRole("button", { name: "Run Audit & Investigate" }, { timeout: 5000 });
    await waitFor(() => expect(runBtn).toBeEnabled());
    fireEvent.click(runBtn);

    const approveBtn = await screen.findByRole("button", { name: "Approve" });
    const rejectBtn = screen.getByRole("button", { name: "Reject" });
    fireEvent.click(approveBtn);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Approving..." })).toBeDisabled();
      expect(rejectBtn).toBeDisabled();
    });
    fireEvent.click(screen.getByRole("button", { name: "Approving..." }));
    expect(approveCalls).toBe(1);

    resolveApprove(
      new Response(
        JSON.stringify({
          thread_id: "gov-hitl-1",
          agent_id: "hitl-bot",
          severity: "loop_storm",
          nodes_visited: ["triage_supervisor", "human_approval"],
          tool_calls: [],
          verifier_retries: 0,
          proposal: null,
          rejected_signatures: [],
          interrupted: false,
          approved: true,
          resolution_status: "approved",
          summary: "Approved.",
        }),
        { status: 200 },
      ),
    );
    await waitFor(() => expect(screen.getByText("Status: approved")).toBeInTheDocument());
  });

  it("renders zero-log empty Audit state with zero NaN values", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/agents")) {
        return new Response(
          JSON.stringify({
            agents: [
              {
                agent_id: "brand-new-agent",
                budget_limit_usd: 5,
                rate_limit_rpm: 30,
                is_paused: false,
                breaker_enabled: true,
                circuit_tripped: false,
                auto_downgrade: true,
                allowed_purpose: "",
                spend_usd: 0,
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/audit")) {
        return new Response(
          JSON.stringify({
            redundancy_output: { flags: [], total_waste_usd: 0, bloat_flags_count: 0 },
            router_output: { flags: [], total_overspend_usd: 0 },
            report_output: { markdown: "", total_waste_usd: 0, total_overspend_usd: 0, grand_total_usd: 0 },
            trace: { total_ms: 4.1, nodes: [] },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/agents/investigate")) {
        return new Response(
          JSON.stringify({
            thread_id: "gov-empty-1",
            agent_id: "brand-new-agent",
            severity: "healthy",
            nodes_visited: ["triage_supervisor"],
            tool_calls: [],
            verifier_retries: 0,
            proposal: null,
            rejected_signatures: [],
            interrupted: false,
            approved: null,
            resolution_status: "healthy_noop",
            summary: "Healthy.",
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ detail: "Not found" }), { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const { container } = render(
      <MemoryRouter initialEntries={["/audit"]}>
        <Audit />
      </MemoryRouter>,
    );

    const runBtn = await screen.findByRole("button", { name: "Run Audit & Investigate" }, { timeout: 5000 });
    await waitFor(() => expect(runBtn).toBeEnabled());
    fireEvent.click(runBtn);

    await waitFor(() => expect(screen.getAllByText("healthy").length).toBeGreaterThanOrEqual(1));
    expect(container.textContent).not.toContain("NaN");
    expect(container.textContent).not.toContain("$NaN");
  });
});
