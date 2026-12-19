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
  });

  it("renders the Home landing page with headline and primary actions", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "Stop runaway AI spend before billing" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Open Console" }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("link", { name: "Read Docs" })).toBeInTheDocument();
  });

  it("renders the Docs page with proxy URL and API reference", () => {
    render(
      <MemoryRouter initialEntries={["/docs"]}>
        <App />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "Docs" })).toBeInTheDocument();
    expect(screen.getAllByText("/proxy/v1/chat/completions").length).toBeGreaterThanOrEqual(1);
  });

  it("surfaces 401 operator-key error in Console and sends X-Operator-Key when configured", async () => {
    setOperatorKey("secret-op-key");
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (url.endsWith("/api/credentials") || url.endsWith("/api/keys")) {
        expect(headers["X-Operator-Key"]).toBe("secret-op-key");
        return new Response(JSON.stringify({ detail: "Invalid or missing X-Operator-Key" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/api/agents")) {
        return new Response(JSON.stringify({ agents: [] }), { status: 200 });
      }
      if (url.includes("/api/calls")) {
        return new Response(JSON.stringify({ calls: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ enabled: true, summary: {}, timeseries: [], by_model: [] }), {
        status: 200,
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter initialEntries={["/console"]}>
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

  it("renders real LangGraph trace timing and node status in Audit", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/agents")) {
        return new Response(
          JSON.stringify({
            agents: [{ agent_id: "support-bot", budget_limit_usd: 5, rate_limit_rpm: 30, is_paused: false, breaker_enabled: true, circuit_tripped: false, auto_downgrade: true, allowed_purpose: "", spend_usd: 0.2 }],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/audit")) {
        return new Response(
          JSON.stringify({
            redundancy_output: { flags: [], total_waste_usd: 0.05, bloat_flags_count: 0, error: null },
            router_output: { flags: [], total_overspend_usd: 0.1, error: null },
            report_output: { markdown: "## Summary\nSaved $0.15", total_waste_usd: 0.05, total_overspend_usd: 0.1, grand_total_usd: 0.15, error: null },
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
      return new Response(JSON.stringify({ detail: "Not found" }), { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter initialEntries={["/audit"]}>
        <App />
      </MemoryRouter>,
    );

    const runBtn = await screen.findByRole("button", { name: "Run Audit" });
    await waitFor(() => expect(runBtn).toBeEnabled());
    fireEvent.click(runBtn);

    await waitFor(() => {
      expect(screen.getByText(/Total runtime: 42\.5 ms/)).toBeInTheDocument();
    });
    expect(screen.getAllByText("OK")).toHaveLength(3);
  });
});
