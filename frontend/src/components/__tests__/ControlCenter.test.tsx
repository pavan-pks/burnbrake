import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import CallLogTable from "@/components/CallLogTable";
import LiveFirewallLog from "@/components/LiveFirewallLog";
import SpendTicker from "@/components/SpendTicker";
import type { Analytics, CallRecord, SpendProjection, StreamEvent } from "@/lib/api";

describe("BurnBrake Control Center components", () => {
  it("renders projected 24h spend and cap exhaustion runway in SpendTicker", () => {
    const analytics: Analytics = {
      total_burn_usd: 1.25,
      total_unprotected_usd: 5.0,
      total_saved_usd: 3.75,
      savings_rate_pct: 75.0,
      total_tokens: 12000,
      avg_latency_ms: 210,
      gateway_overhead_ms: 11,
      active_agents: 2,
      capped_agents: 2,
      blocked_calls: 4,
      series: [],
      tiers: [],
      by_agent: [],
      caps: {},
    };
    const projection: SpendProjection = {
      current_spend_usd: 1.25,
      budget_limit_usd: 5.0,
      remaining_budget_usd: 3.75,
      burn_rate_per_hour: 0.75,
      projected_24h_usd: 18.0,
      projected_30d_usd: 540.0,
      hours_to_cap_exhaustion: 5.0,
    };

    render(<SpendTicker analytics={analytics} projection={projection} />);
    expect(screen.getByText("Projected 24h")).toBeInTheDocument();
    expect(screen.getByText("$18.00 (5.0h cap)")).toBeInTheDocument();
    expect(screen.getByText("$3.7500 (75.0%)")).toBeInTheDocument();
  });

  it("displays Blocked (429) and Saved USD instead of 0 / 0 on blocked calls", () => {
    const calls: CallRecord[] = [
      {
        id: 101,
        agent_id: "support-bot",
        task_id: "t-1",
        prompt: "Write a sneaker scraper",
        model: "gpt-4o",
        tokens_in: 0,
        tokens_out: 0,
        cost_usd: 0,
        unprotected_cost_usd: 0.015,
        saved_usd: 0.015,
        is_blocked: true,
        latency_ms: 10,
        timestamp: "2026-12-18T10:00:00Z",
      },
      {
        id: 102,
        agent_id: "finance-bot",
        task_id: "t-2",
        prompt: "Write a fantasy novel",
        model: "gpt-4o",
        tokens_in: 0,
        tokens_out: 0,
        cost_usd: 0,
        unprotected_cost_usd: 0.02,
        saved_usd: 0.02,
        is_blocked: true,
        block_reason: "OFF_SCOPE: prompt outside allowed purpose",
        latency_ms: 9,
        timestamp: "2026-12-18T10:01:00Z",
      },
    ];

    render(<CallLogTable calls={calls} />);
    expect(screen.getByText("Blocked (429)")).toBeInTheDocument();
    expect(screen.getByText("Blocked (403)")).toBeInTheDocument();
    expect(screen.getByText("Saved $0.0150")).toBeInTheDocument();
    expect(screen.getByText("Saved $0.0200")).toBeInTheDocument();
  });

  it("renders OFF_SCOPE (403) blocks and enforcement state in LiveFirewallLog", () => {
    const logs: StreamEvent[] = [
      {
        type: "blocked",
        timestamp: "2026-12-19T05:00:00Z",
        agent_id: "finance-bot",
        requested_model: "gpt-4o",
        served_model: "burnbrake-gateway-block",
        actual_cost_usd: 0,
        unprotected_cost_usd: 0.012,
        saved_usd: 0.012,
        status: "blocked",
        reason: "OFF_SCOPE: prompt outside allowed purpose",
        log_line: "BLOCKED (403) — finance-bot (gpt-4o) | OFF_SCOPE | saved $0.0120",
      },
    ];

    render(<LiveFirewallLog logs={logs} streamConnected={true} workbenchEnabled={true} />);
    expect(screen.getByText("SSE connected")).toBeInTheDocument();
    expect(screen.getByText("Enforcement active")).toBeInTheDocument();
    expect(
      screen.getByText("BLOCKED (403) — finance-bot (gpt-4o) | OFF_SCOPE | saved $0.0120"),
    ).toBeInTheDocument();
  });
});
