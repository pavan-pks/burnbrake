import { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PROXY_BASE_URL, type AgentPolicy, type AnalyticsResponse, type CallRecord } from "../lib/api";
import { IconDownload, IconInspect } from "./Icons";

interface CallTracePanelProps {
  calls: CallRecord[];
  analytics: AnalyticsResponse | null;
  agents: AgentPolicy[];
  initialStatusFilter?: StatusFilter;
}

type StatusFilter = "all" | "allowed" | "403" | "429";

const TOOLTIP_STYLE = {
  background: "var(--tooltip-bg)",
  border: "1px solid var(--tooltip-border)",
  borderRadius: "8px",
  fontSize: "12px",
  color: "var(--tooltip-ink)",
};

function usd(value: number | undefined | null): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return "$0.00";
  return n < 0.01 && n > 0 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function csvEscape(value: string | number | boolean | null | undefined): string {
  const raw = String(value ?? "");
  if (raw.includes(",") || raw.includes('"') || raw.includes("\n")) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

function triggerDownload(filename: string, mime: string, body: string) {
  const blob = new Blob([body], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function CallTracePanel({
  calls,
  analytics,
  agents,
  initialStatusFilter = "all",
}: CallTracePanelProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(initialStatusFilter);
  const [agentFilter, setAgentFilter] = useState<string>("all");
  const [search, setSearch] = useState<string>("");
  const [selectedCall, setSelectedCall] = useState<CallRecord | null>(null);
  const [curlCopied, setCurlCopied] = useState(false);

  useEffect(() => {
    setStatusFilter(initialStatusFilter);
  }, [initialStatusFilter]);

  const handleCopyCurl = async (c: CallRecord) => {
    const model = c.requested_model || c.model || "gpt-4o";
    const escapedPrompt = (c.prompt || "Hello").replace(/'/g, "'\\''");
    const cmd = `curl -X POST ${PROXY_BASE_URL}/chat/completions \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer $BURNBRAKE_VIRTUAL_KEY" \\\n  -d '{"model":"${model}","messages":[{"role":"user","content":"${escapedPrompt}"}]}'`;
    try {
      await navigator.clipboard.writeText(cmd);
      setCurlCopied(true);
      setTimeout(() => setCurlCopied(false), 2000);
    } catch {
      // ignore clipboard errors in headless environments
    }
  };

  const agentOptions = useMemo(() => {
    const ids = new Set<string>();
    agents.forEach((a) => ids.add(a.agent_id));
    calls.forEach((c) => ids.add(c.agent_id));
    return Array.from(ids).sort();
  }, [agents, calls]);

  const latencyStats = useMemo(() => {
    const values = calls
      .map((c) => Number(c.latency_ms))
      .filter((v) => Number.isFinite(v) && v >= 0)
      .sort((a, b) => a - b);
    return {
      p50: percentile(values, 50),
      p95: percentile(values, 95),
      count: values.length,
    };
  }, [calls]);

  const filteredCalls = useMemo(() => {
    const q = search.trim().toLowerCase();
    return calls.filter((c) => {
      const is403 = c.is_blocked && Boolean(c.block_reason?.includes("OFF_SCOPE"));
      if (statusFilter === "allowed" && c.is_blocked) return false;
      if (statusFilter === "403" && !is403) return false;
      if (statusFilter === "429" && (!c.is_blocked || is403)) return false;
      if (agentFilter !== "all" && c.agent_id !== agentFilter) return false;
      if (q) {
        const hay = `${c.agent_id} ${c.model} ${c.served_model ?? ""} ${c.prompt} ${c.block_reason ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [calls, statusFilter, agentFilter, search]);

  const byModel = analytics?.by_model ?? [];

  const budgetRows = useMemo(() => {
    return [...agents]
      .map((a) => {
        const spend = Number(a.spend_usd ?? 0);
        const cap = Number(a.budget_limit_usd ?? 0);
        const pct = cap > 0 ? Math.min(100, (spend / cap) * 100) : 0;
        const over = cap > 0 && spend > cap;
        return {
          agent_id: a.agent_id,
          spend,
          cap,
          pct,
          over,
          tripped: a.circuit_tripped,
          paused: a.is_paused,
        };
      })
      .sort((a, b) => b.pct - a.pct);
  }, [agents]);

  const handleExportCsv = () => {
    const header = [
      "id",
      "timestamp",
      "agent_id",
      "requested_model",
      "served_model",
      "is_blocked",
      "block_reason",
      "tokens_in",
      "tokens_out",
      "cost_usd",
      "unprotected_cost_usd",
      "saved_usd",
      "latency_ms",
      "prompt",
    ].join(",");
    const rows = filteredCalls.map((c) =>
      [
        c.id,
        c.timestamp,
        c.agent_id,
        c.requested_model || c.model,
        c.served_model || c.model,
        c.is_blocked,
        c.block_reason || "",
        c.tokens_in,
        c.tokens_out,
        c.cost_usd,
        c.unprotected_cost_usd,
        c.saved_usd,
        c.latency_ms,
        c.prompt,
      ]
        .map(csvEscape)
        .join(",")
    );
    triggerDownload("burnbrake-calls.csv", "text/csv;charset=utf-8", [header, ...rows].join("\n"));
  };

  const handleExportJson = () => {
    triggerDownload(
      "burnbrake-calls.json",
      "application/json;charset=utf-8",
      JSON.stringify(filteredCalls, null, 2)
    );
  };

  return (
    <div className="stack" style={{ gap: "18px" }}>
      <div className="grid-2">
        <div className="card">
          <div className="row-between" style={{ marginBottom: "10px" }}>
            <div>
              <div className="metric-label">Model mix</div>
              <h3 style={{ margin: "2px 0 0", fontSize: "1rem" }}>Calls and spend by served model</h3>
            </div>
            <div className="row" style={{ gap: "8px" }}>
              <span className="pill mono numeric" title="Median proxy + upstream latency across recent calls">
                P50 {latencyStats.p50.toFixed(0)} ms
              </span>
              <span className="pill mono numeric" title="95th percentile latency across recent calls">
                P95 {latencyStats.p95.toFixed(0)} ms
              </span>
            </div>
          </div>

          {byModel.length === 0 ? (
            <div className="muted" style={{ padding: "36px 0", textAlign: "center", fontSize: "0.875rem" }}>
              No model distribution yet — send a request through the proxy to populate.
            </div>
          ) : (
            <div style={{ width: "100%", height: 210 }}>
              <ResponsiveContainer>
                <BarChart data={byModel} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="model" tick={{ fontSize: 11, fill: "var(--ink-muted)" }} />
                  <YAxis tick={{ fontSize: 11, fill: "var(--ink-muted)" }} allowDecimals={false} />
                  <Tooltip
                    contentStyle={TOOLTIP_STYLE}
                    formatter={(value: number, name: string) =>
                      name === "spend_usd" ? [usd(value), "Spend"] : [value, "Calls"]
                    }
                  />
                  <Bar dataKey="calls" name="Calls" fill="var(--neon-cyan)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="card">
          <div className="row-between" style={{ marginBottom: "10px" }}>
            <div>
              <div className="metric-label">Latency and savings</div>
              <h3 style={{ margin: "2px 0 0", fontSize: "1rem" }}>Per-model cost ledger</h3>
            </div>
            <span className="muted mono" style={{ fontSize: "0.78rem" }}>
              {latencyStats.count} sampled
            </span>
          </div>
          {byModel.length === 0 ? (
            <div className="muted" style={{ padding: "36px 0", textAlign: "center", fontSize: "0.875rem" }}>
              Model cost breakdown appears once calls are recorded.
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Model</th>
                    <th className="numeric">Calls</th>
                    <th className="numeric">Spend</th>
                  </tr>
                </thead>
                <tbody>
                  {byModel.map((m) => (
                    <tr key={m.model}>
                      <td className="mono">{m.model}</td>
                      <td className="numeric mono">{m.calls}</td>
                      <td className="numeric mono">{usd(m.spend_usd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="row-between" style={{ marginBottom: "12px" }}>
          <div>
            <div className="metric-label">Budget headroom</div>
            <h3 style={{ margin: "2px 0 0", fontSize: "1rem" }}>Per-agent spend vs. hard cap</h3>
          </div>
          {analytics?.summary && (
            <span className="pill pill-lime mono numeric">
              Saved {usd(analytics.summary.total_saved_usd)} counterfactual
            </span>
          )}
        </div>
        {budgetRows.length === 0 ? (
          <div className="muted" style={{ fontSize: "0.875rem" }}>
            Register an agent policy above to track live cap utilization.
          </div>
        ) : (
          <div className="stack" style={{ gap: "10px" }}>
            {budgetRows.map((row) => (
              <div key={row.agent_id} style={{ display: "grid", gap: "5px" }}>
                <div className="row-between" style={{ fontSize: "0.82rem" }}>
                  <div className="row" style={{ gap: "8px" }}>
                    <span className="mono">{row.agent_id}</span>
                    {row.tripped && <span className="pill pill-coral">Circuit tripped</span>}
                    {!row.tripped && row.paused && <span className="pill">Paused</span>}
                  </div>
                  <span className="mono numeric muted">
                    {usd(row.spend)} / {row.cap > 0 ? `$${row.cap.toFixed(2)}` : "Uncapped"} (
                    {row.pct.toFixed(0)}%)
                  </span>
                </div>
                <div
                  style={{
                    height: "8px",
                    borderRadius: "999px",
                    background: "var(--bg-elevated)",
                    border: "1px solid var(--border)",
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: "100%",
                      height: "100%",
                      transform: `scaleX(${Math.max(row.spend > 0 ? 0.02 : 0, row.pct / 100)})`,
                      transformOrigin: "left",
                      background:
                        row.over || row.tripped
                          ? "var(--neon-coral)"
                          : row.pct >= 80
                            ? "var(--neon-cyan)"
                            : "var(--neon-lime)",
                      transition: "transform 240ms ease",
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <div className="row-between" style={{ flexWrap: "wrap", gap: "10px", marginBottom: "12px" }}>
          <div>
            <div className="metric-label">Request log</div>
            <h3 style={{ margin: "2px 0 0", fontSize: "1rem" }}>
              Intercepted calls ({filteredCalls.length} of {calls.length})
            </h3>
          </div>
          <div className="row" style={{ gap: "8px", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={handleExportCsv}
              disabled={filteredCalls.length === 0}
            >
              <IconDownload />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={handleExportJson}
              disabled={filteredCalls.length === 0}
            >
              <IconDownload />
              <span>Export JSON</span>
            </button>
          </div>
        </div>

        <div
          className="row"
          style={{
            gap: "10px",
            flexWrap: "wrap",
            marginBottom: "14px",
            padding: "10px 12px",
            background: "var(--bg-elevated)",
            border: "1px solid var(--border)",
            borderRadius: "8px",
          }}
        >
          <select
            aria-label="Filter by status"
            className="select"
            style={{ width: "auto", minWidth: "155px" }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
          >
            <option value="all">All statuses</option>
            <option value="allowed">Allowed (200)</option>
            <option value="403">Blocked (403)</option>
            <option value="429">Blocked (429)</option>
          </select>

          <select
            aria-label="Filter by agent"
            className="select"
            style={{ width: "auto", minWidth: "165px" }}
            value={agentFilter}
            onChange={(e) => setAgentFilter(e.target.value)}
          >
            <option value="all">All agents</option>
            {agentOptions.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>

          <input
            aria-label="Search prompts and models"
            className="input"
            style={{ flex: "1 1 220px" }}
            placeholder="Search prompt, model, or block reason..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {(statusFilter !== "all" || agentFilter !== "all" || search.trim() !== "") && (
          <div className="row" style={{ gap: 8, marginBottom: 12 }}>
            {statusFilter !== "all" && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setStatusFilter("all")}
              >
                Status: {statusFilter === "allowed" ? "200 OK" : statusFilter} ×
              </button>
            )}
            {agentFilter !== "all" && (
              <button
                type="button"
                className="btn btn-sm mono"
                onClick={() => setAgentFilter("all")}
              >
                Agent: {agentFilter} ×
              </button>
            )}
            {search.trim() !== "" && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setSearch("")}
              >
                Query: "{search.trim()}" ×
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setStatusFilter("all");
                setAgentFilter("all");
                setSearch("");
              }}
            >
              Clear all
            </button>
          </div>
        )}

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Agent</th>
                <th>Route</th>
                <th>Outcome</th>
                <th className="numeric">Latency</th>
                <th className="numeric">Cost / Saved</th>
                <th style={{ textAlign: "right" }}>Trace</th>
              </tr>
            </thead>
            <tbody>
              {filteredCalls.length === 0 ? (
                <tr>
                  <td colSpan={6} className="muted">
                    {calls.length === 0
                      ? "No calls logged yet."
                      : "No calls match the current filters."}
                  </td>
                </tr>
              ) : (
                filteredCalls.slice(0, 25).map((c) => {
                  const is403 = c.is_blocked && Boolean(c.block_reason?.includes("OFF_SCOPE"));
                  const requested = c.requested_model || c.model;
                  const served = c.served_model || c.model;
                  const downgraded = !c.is_blocked && requested !== served;
                  return (
                    <tr
                      key={c.id}
                      onClick={() => setSelectedCall(c)}
                      style={{ cursor: "pointer" }}
                    >
                      <td className="mono">{c.agent_id}</td>
                      <td className="mono" style={{ fontSize: "0.82rem" }}>
                        {downgraded ? (
                          <span>
                            <span className="muted">{requested}</span> -&gt; {served}
                          </span>
                        ) : (
                          served
                        )}
                      </td>
                      <td>
                        {c.is_blocked ? (
                          <span className="pill pill-coral" title={c.block_reason}>
                            {is403 ? "Blocked (403)" : "Blocked (429)"}
                          </span>
                        ) : c.would_have_blocked ? (
                          <span
                            className="pill mono"
                            title={c.block_reason}
                            style={{
                              background: "rgba(251, 191, 36, 0.14)",
                              borderColor: "var(--neon-amber)",
                              color: "var(--neon-amber)",
                            }}
                          >
                            WOULD BLOCK
                          </span>
                        ) : (
                          <span className="pill pill-lime numeric mono">
                            Allowed ({c.tokens_in}/{c.tokens_out} tok)
                          </span>
                        )}
                      </td>
                      <td className="numeric mono muted">
                        {Number(c.latency_ms ?? 0).toFixed(0)} ms
                      </td>
                      <td className="numeric mono">
                        {c.is_blocked ? (
                          <span style={{ color: "var(--neon-lime)" }}>
                            Saved {usd(c.saved_usd)}
                          </span>
                        ) : (
                          usd(c.cost_usd)
                        )}
                      </td>
                      <td style={{ textAlign: "right" }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedCall(c);
                          }}
                        >
                          <IconInspect />
                          <span>Inspect</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selectedCall && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Call trace inspector"
          style={{
            position: "fixed",
            inset: 0,
            background: "var(--backdrop)",
            display: "flex",
            justifyContent: "flex-end",
            zIndex: 60,
          }}
          onClick={() => setSelectedCall(null)}
        >
          <div
            style={{
              width: "min(540px, 100vw)",
              height: "100%",
              background: "var(--surface)",
              borderLeft: "1px solid var(--border-strong)",
              padding: "24px",
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: "16px",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="row-between">
              <div>
                <div className="metric-label">Trace Inspector</div>
                <h3 style={{ margin: "2px 0 0", fontSize: "1.1rem" }}>
                  Call #{selectedCall.id} ({selectedCall.agent_id})
                </h3>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void handleCopyCurl(selectedCall)}
                >
                  {curlCopied ? "Copied ✓" : "Copy as cURL"}
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setSelectedCall(null)}>
                  Close
                </button>
              </div>
            </div>

            <div className="grid-2" style={{ gap: "10px" }}>
              <div className="metric-card" style={{ padding: "12px" }}>
                <div className="muted" style={{ fontSize: "0.75rem" }}>Requested to Served</div>
                <div className="mono" style={{ fontSize: "0.85rem", marginTop: "4px" }}>
                  {(selectedCall.requested_model || selectedCall.model)} to{" "}
                  {(selectedCall.served_model || selectedCall.model)}
                </div>
              </div>
              <div className="metric-card" style={{ padding: "12px" }}>
                <div className="muted" style={{ fontSize: "0.75rem" }}>Latency and Tokens</div>
                <div className="mono numeric" style={{ fontSize: "0.85rem", marginTop: "4px" }}>
                  {Number(selectedCall.latency_ms ?? 0).toFixed(1)} ms ({selectedCall.tokens_in}/
                  {selectedCall.tokens_out} tok)
                </div>
              </div>
              <div className="metric-card" style={{ padding: "12px" }}>
                <div className="muted" style={{ fontSize: "0.75rem" }}>Actual vs Unprotected</div>
                <div className="mono numeric" style={{ fontSize: "0.85rem", marginTop: "4px" }}>
                  {usd(selectedCall.cost_usd)} / {usd(selectedCall.unprotected_cost_usd)}
                </div>
              </div>
              <div className="metric-card" style={{ padding: "12px" }}>
                <div className="muted" style={{ fontSize: "0.75rem" }}>Saved</div>
                <div
                  className="mono numeric"
                  style={{ fontSize: "0.85rem", marginTop: "4px", color: "var(--neon-lime)" }}
                >
                  {usd(selectedCall.saved_usd)}
                </div>
              </div>
            </div>

            <div>
              <div className="metric-label" style={{ marginBottom: "6px" }}>Timestamp</div>
              <div className="mono muted" style={{ fontSize: "0.82rem" }}>
                {selectedCall.timestamp}
              </div>
            </div>

            {selectedCall.gate_timings && (
              <div className="stack" style={{ gap: 8 }}>
                <div className="metric-label">Pre-dispatch gate waterfall</div>
                <div
                  style={{
                    border: "1px solid var(--border)",
                    borderRadius: "var(--radius-sm)",
                    padding: "10px 12px",
                    background: "var(--bg-elevated)",
                    display: "grid",
                    gap: 8,
                  }}
                >
                  {(() => {
                    const labels: Array<[string, string]> = [
                      ["vault", "01 Vault Auth"],
                      ["kill_switch", "02 Kill Switch"],
                      ["purpose_guard", "03 Purpose Guard"],
                      ["loop_cap", "04 Loop & Cap"],
                      ["routing", "05 Fast-Path Downgrade"],
                    ];
                    const timings = selectedCall.gate_timings!;
                    const maxMs = Math.max(
                      1,
                      ...labels.map(([k]) => Number(timings[k]?.ms ?? 0)),
                    );
                    return labels.map(([key, label]) => {
                      const g = timings[key] ?? { ms: 0, result: "PASS" };
                      const res = String(g.result || "PASS");
                      const barColor = res.includes("BLOCK 403") || res.includes("BLOCK 429") || res.includes("CLOSED")
                        ? "var(--neon-coral)"
                        : res.includes("WOULD") || res.includes("OPEN") || res.includes("DOWNGRADED")
                          ? "var(--neon-amber)"
                          : "var(--neon-lime)";
                      const pct = Math.max(0.06, Math.min(1, Number(g.ms ?? 0) / maxMs));
                      return (
                        <div key={key} style={{ display: "grid", gap: 3 }}>
                          <div className="row-between" style={{ fontSize: "0.76rem" }}>
                            <span className="mono">{label}</span>
                            <span className="mono numeric" style={{ color: barColor }}>
                              {Number(g.ms ?? 0).toFixed(2)} ms · {res}
                            </span>
                          </div>
                          <div
                            style={{
                              height: 5,
                              borderRadius: 999,
                              background: "var(--surface)",
                              overflow: "hidden",
                            }}
                          >
                            <div
                              style={{
                                width: "100%",
                                height: "100%",
                                transform: `scaleX(${pct})`,
                                transformOrigin: "left",
                                background: barColor,
                              }}
                            />
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>
            )}

            {(selectedCall.is_blocked || selectedCall.would_have_blocked || selectedCall.block_reason) && (
              <div
                style={{
                  padding: "12px",
                  borderRadius: "8px",
                  background: selectedCall.would_have_blocked
                    ? "rgba(251, 191, 36, 0.12)"
                    : "var(--neon-coral-soft)",
                  border: `1px solid ${
                    selectedCall.would_have_blocked
                      ? "var(--neon-amber)"
                      : "var(--border-coral)"
                  }`,
                }}
              >
                <div
                  className="metric-label"
                  style={{
                    color: selectedCall.would_have_blocked
                      ? "var(--neon-amber)"
                      : "var(--neon-coral)",
                  }}
                >
                  {selectedCall.would_have_blocked ? "Shadow Decision" : "Block Reason"}
                </div>
                <div className="mono" style={{ fontSize: "0.85rem", marginTop: "4px" }}>
                  {selectedCall.block_reason || "Blocked by BurnBrake guardrail"}
                </div>
              </div>
            )}

            <div>
              <div className="metric-label" style={{ marginBottom: "6px" }}>Captured Prompt</div>
              <pre
                className="code-block"
                style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", margin: 0 }}
              >
                {selectedCall.prompt || "(empty prompt)"}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
