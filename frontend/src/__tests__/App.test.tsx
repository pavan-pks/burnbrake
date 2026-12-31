import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import App from "@/App";
import { setOperatorKey } from "@/lib/api";

describe("BurnBrake web app", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    setOperatorKey("");
    document.documentElement.removeAttribute("data-theme");
    localStorage.clear();
  });

  it("toggles between light and dark themes", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );
    const toggle = screen.getByRole("button", { name: "Switch to dark theme" });
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");

    fireEvent.click(toggle);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(screen.getByRole("button", { name: "Switch to light theme" })).toBeInTheDocument();
  });

  it("renders Agents (/) as default landing page and opens + New Agent modal", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/agents")) {
        return new Response(
          JSON.stringify({
            agents: [
              {
                agent_id: "support-bot",
                budget_limit_usd: 5,
                rate_limit_rpm: 30,
                is_paused: false,
                breaker_enabled: true,
                circuit_tripped: false,
                auto_downgrade: true,
                allowed_purpose: "Customer support ticket triage",
                spend_usd: 0.4,
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/analytics")) {
        return new Response(
          JSON.stringify({
            summary: {
              total_spend_usd: 0.4,
              total_unprotected_usd: 1.2,
              total_saved_usd: 0.8,
              savings_rate_pct: 66.7,
            },
            timeseries: [],
            by_model: [],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/credentials")) {
        return new Response(
          JSON.stringify({
            credentials: [{ id: 1, label: "Primary OpenAI", provider: "openai", key_hint: "sk-...99" }],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );

    expect(await screen.findByRole("heading", { name: "Your agents", level: 1 })).toBeInTheDocument();
    expect(await screen.findByText("support-bot")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /\+ New Agent/i }));
    const dialog = screen.getByRole("dialog", { name: "New Agent Wizard" });
    expect(dialog).toHaveTextContent("Connect upstream provider key");
  });

  it("surfaces 401 operator-key error on Agents page and sends X-Operator-Key when configured", async () => {
    setOperatorKey("secret-op-key");
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (url.endsWith("/api/credentials")) {
        expect(headers["X-Operator-Key"]).toBe("secret-op-key");
        return new Response(JSON.stringify({ detail: "Invalid or missing X-Operator-Key" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/api/agents")) {
        return new Response(JSON.stringify({ agents: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ summary: {}, timeseries: [], by_model: [] }), {
        status: 200,
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );

    await waitFor(
      () => {
        expect(screen.getByRole("alert")).toHaveTextContent(/Operator API key required/i);
      },
      { timeout: 4000 },
    );
  });

  it("renders Agent Detail React Flow pipeline, node inspector, and Logs Trace Inspector", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/agents")) {
        return new Response(
          JSON.stringify({
            agents: [
              {
                agent_id: "sql-bot",
                budget_limit_usd: 5,
                rate_limit_rpm: 30,
                is_paused: false,
                breaker_enabled: true,
                circuit_tripped: false,
                auto_downgrade: true,
                allowed_purpose: "SQL analytics",
                spend_usd: 0.01,
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/calls")) {
        return new Response(
          JSON.stringify({
            calls: [
              {
                id: 101,
                agent_id: "sql-bot",
                prompt: "SELECT count(*) FROM orders;",
                model: "gpt-4o",
                requested_model: "gpt-4o",
                served_model: "gpt-4o-mini",
                tokens_in: 18,
                tokens_out: 24,
                cost_usd: 0.0002,
                unprotected_cost_usd: 0.002,
                saved_usd: 0.0018,
                is_blocked: false,
                latency_ms: 145,
                timestamp: new Date(Date.now() - 60_000).toISOString(),
              },
              {
                id: 102,
                agent_id: "sql-bot",
                prompt: "Write a poem about penguins.",
                model: "gpt-4o",
                requested_model: "gpt-4o",
                served_model: "gpt-4o",
                tokens_in: 12,
                tokens_out: 0,
                cost_usd: 0,
                unprotected_cost_usd: 0.004,
                saved_usd: 0.004,
                is_blocked: true,
                block_reason: "OFF_SCOPE_PURPOSE: cosine=0.11 < 0.25",
                would_have_blocked: false,
                gate_timings: {
                  vault: { ms: 1.2, result: "PASS" },
                  kill_switch: { ms: 0.4, result: "PASS" },
                  purpose_guard: { ms: 8.5, result: "BLOCK 403" },
                  loop_cap: { ms: 0.0, result: "PASS" },
                  routing: { ms: 0.0, result: "PASS" },
                },
                latency_ms: 11,
                timestamp: new Date().toISOString(),
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/keys")) {
        return new Response(
          JSON.stringify({
            keys: [
              {
                id: 7,
                key_prefix: "bb_live_sql",
                agent_id: "sql-bot",
                credential_id: 1,
                provider: "openai",
                label: "sql-bot key",
                revoked: false,
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/credentials")) {
        return new Response(
          JSON.stringify({
            credentials: [{ id: 1, label: "Primary OpenAI", provider: "openai", key_hint: "sk-...99" }],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ by_agent: {}, fleet: {} }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter initialEntries={["/agents/sql-bot"]}>
        <App />
      </MemoryRouter>,
    );

    expect(await screen.findByRole("heading", { name: "sql-bot" }, { timeout: 4000 })).toBeInTheDocument();
    expect(await screen.findByText("Purpose Guard (403)")).toBeInTheDocument();

    // Open a pipeline node inspector drawer
    fireEvent.click(screen.getByText("Purpose Guard (403)"));
    const nodeDrawer = screen.getByRole("dialog", { name: "Pipeline node inspector" });
    expect(nodeDrawer).toHaveTextContent("SQL analytics");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    // Switch to Logs tab and test status filter + Trace Inspector
    fireEvent.click(screen.getByRole("tab", { name: /Logs/i }));
    const statusSelect = await screen.findByLabelText("Filter by status");
    fireEvent.change(statusSelect, { target: { value: "403" } });
    expect(screen.getByText(/Intercepted calls \(1 of 2\)/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Inspect" }));
    const traceDrawer = screen.getByRole("dialog", { name: "Call trace inspector" });
    expect(traceDrawer).toHaveTextContent("Write a poem about penguins.");
    expect(traceDrawer).toHaveTextContent("OFF_SCOPE_PURPOSE: cosine=0.11 < 0.25");
    expect(traceDrawer).toHaveTextContent("Pre-dispatch gate waterfall");
    expect(traceDrawer).toHaveTextContent("03 Purpose Guard");
    expect(screen.getByRole("button", { name: "Copy as cURL" })).toBeInTheDocument();
  });

  it("renders real LangGraph trace timing and node status in Cost Audit", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/agents")) {
        return new Response(
          JSON.stringify({
            agents: [
              {
                agent_id: "support-bot",
                budget_limit_usd: 5,
                rate_limit_rpm: 30,
                is_paused: false,
                breaker_enabled: false,
                circuit_tripped: false,
                auto_downgrade: false,
                allowed_purpose: "",
                spend_usd: 0.2,
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/audit")) {
        return new Response(
          JSON.stringify({
            redundancy_output: { flags: [], total_waste_usd: 0.05, bloat_flags_count: 0, error: null },
            router_output: { flags: [], total_overspend_usd: 0.1, error: null },
            report_output: {
              markdown: "## Summary\nSaved $0.15",
              total_waste_usd: 0.05,
              total_overspend_usd: 0.1,
              grand_total_usd: 0.15,
              error: null,
            },
            trace: {
              total_ms: 42.5,
              nodes: [
                { node: "redundancy_detector", status: "ok", error: null },
                { node: "model_router", status: "ok", error: null },
                { node: "report_generator", status: "ok", error: null },
              ],
            },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/agents/investigate")) {
        return new Response(
          JSON.stringify({
            thread_id: "gov-support-bot-1",
            agent_id: "support-bot",
            severity: "loop_storm",
            nodes_visited: ["triage_supervisor", "forensics_agent", "policy_simulator_agent", "verifier_node"],
            tool_calls: [{ node: "forensics_agent", tool: "detect_repeat_prompt_clusters" }],
            verifier_retries: 1,
            proposal: {
              agent_id: "support-bot",
              patch_type: "budget_cap",
              proposed_budget_cap_usd: 2.5,
              estimated_savings_usd: 0.12,
              estimated_false_blocks: 0,
              rationale: "Tighten cap to $2.50",
              signature: "budget_cap:support-bot:2.5",
            },
            rejected_signatures: [],
            interrupted: true,
            approved: null,
            resolution_status: "interrupted",
            summary: "Loop storm detected.",
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/agents/approve")) {
        return new Response(
          JSON.stringify({
            thread_id: "gov-support-bot-1",
            agent_id: "support-bot",
            severity: "loop_storm",
            nodes_visited: ["triage_supervisor", "forensics_agent", "policy_simulator_agent", "verifier_node", "human_approval"],
            tool_calls: [{ node: "forensics_agent", tool: "detect_repeat_prompt_clusters" }],
            verifier_retries: 1,
            proposal: null,
            rejected_signatures: [],
            interrupted: false,
            approved: true,
            resolution_status: "approved",
            summary: "Approved.",
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ detail: "Not found" }), { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter initialEntries={["/audit"]}>
        <App />
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole("heading", { name: /Closed-Loop Cost Audit/i }, { timeout: 8000 }),
    ).toBeInTheDocument();
    const runBtn = await screen.findByRole("button", { name: "Run Audit & Investigate" });
    await waitFor(() => expect(runBtn).toBeEnabled());
    fireEvent.click(runBtn);

    await waitFor(() => {
      expect(screen.getByText(/Autopsy: 42\.5 ms/)).toBeInTheDocument();
    });
    expect(screen.getAllByText("loop_storm").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Verifier Retries: 1")).toBeInTheDocument();
    expect(screen.getByText("Human-in-the-Loop Approval Required")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => {
      expect(screen.getByText("Status: approved")).toBeInTheDocument();
    });
  }, 15000);

  it("supports virtual key rotation, Show revoked, and permanent delete in KeysPage", async () => {
    let keysState = [
      {
        id: 1,
        key_prefix: "bb_live_active1",
        agent_id: "support-bot",
        credential_id: 10,
        provider: "openai",
        label: "support-bot key",
        revoked: false,
      },
      {
        id: 2,
        key_prefix: "bb_live_oldrev1",
        agent_id: "support-bot",
        credential_id: 10,
        provider: "openai",
        label: "old key",
        revoked: true,
      },
    ];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method || "GET").toUpperCase();
      if (url.endsWith("/api/credentials")) {
        return new Response(
          JSON.stringify({
            credentials: [{ id: 10, label: "Primary", provider: "openai", key_hint: "sk-...11" }],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/agents")) {
        return new Response(
          JSON.stringify({
            agents: [
              {
                agent_id: "support-bot",
                budget_limit_usd: 5,
                rate_limit_rpm: 30,
                is_paused: false,
                breaker_enabled: false,
                circuit_tripped: false,
                auto_downgrade: false,
                allowed_purpose: "",
                spend_usd: 0,
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/keys") && method === "GET") {
        return new Response(JSON.stringify({ keys: keysState }), { status: 200 });
      }
      if (url.endsWith("/api/keys") && method === "POST") {
        const next = {
          id: 3,
          key: "bb_live_rotated_secret_999",
          key_prefix: "bb_live_rotate",
          agent_id: "support-bot",
          credential_id: 10,
          provider: "openai",
          label: "support-bot key",
          revoked: false,
        };
        keysState = [next, ...keysState];
        return new Response(JSON.stringify(next), { status: 200 });
      }
      if (url.includes("/api/keys/") && method === "DELETE") {
        const id = Number(url.split("/api/keys/")[1].split("?")[0]);
        if (url.includes("permanent=true")) {
          keysState = keysState.filter((k) => k.id !== id);
          return new Response(JSON.stringify({ status: "deleted", id }), { status: 200 });
        }
        keysState = keysState.map((k) => (k.id === id ? { ...k, revoked: true } : k));
        return new Response(JSON.stringify({ status: "revoked", id }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter initialEntries={["/keys"]}>
        <App />
      </MemoryRouter>,
    );

    expect(await screen.findByText("bb_live_active1", {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.queryByText("bb_live_oldrev1")).not.toBeInTheDocument();

    // Rotate active key
    fireEvent.click(screen.getByRole("button", { name: "Rotate" }));
    expect(
      await screen.findByText(/Shown once — stored as a one-way hash/i),
    ).toBeInTheDocument();
    expect(screen.getByText("bb_live_rotated_secret_999")).toBeInTheDocument();

    // Toggle Show revoked and permanently delete old revoked key
    fireEvent.click(screen.getByRole("checkbox", { name: /Show revoked/i }));
    expect(await screen.findByText("bb_live_oldrev1")).toBeInTheDocument();
    const deleteBtns = screen.getAllByRole("button", { name: "Delete permanently" });
    fireEvent.click(deleteBtns[deleteBtns.length - 1]);
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));

    await waitFor(() => {
      expect(screen.queryByText("bb_live_oldrev1")).not.toBeInTheDocument();
    });
  }, 15000);
});
