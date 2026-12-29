import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { CallTracePanel } from "@/components/CallTracePanel";
import MetricCard from "@/components/MetricCard";
import PolicyFlowCanvas from "@/components/PolicyFlowCanvas";
import SectionCard from "@/components/SectionCard";
import {
  API_BASE_URL,
  getAgents,
  getCalls,
  getProjections,
  listCredentials,
  listVirtualKeys,
  resetPolicy,
  savePolicy,
  type AgentPolicy,
  type AnalyticsResponse,
  type CallRecord,
  type ProjectionsResponse,
  type StreamEvent,
  type UpstreamCredential,
  type VirtualKey,
} from "@/lib/api";

type DetailTab = "pipeline" | "overview" | "logs";
type TimeRange = "1h" | "24h" | "7d";
const RANGE_HOURS: Record<TimeRange, number> = { "1h": 1, "24h": 24, "7d": 168 };

function usd(v: number, digits = 4): string {
  return `$${Number.isFinite(v) ? v.toFixed(digits) : "0.0000"}`;
}

export default function AgentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const agentId = decodeURIComponent(id || "");

  const [tab, setTab] = useState<DetailTab>("pipeline");
  const [logsStatusFilter, setLogsStatusFilter] = useState<"all" | "allowed" | "403" | "429">("all");
  const [timeRange, setTimeRange] = useState<TimeRange>("24h");
  const [agents, setAgents] = useState<AgentPolicy[]>([]);
  const [calls, setCalls] = useState<CallRecord[]>([]);
  const [keys, setKeys] = useState<VirtualKey[]>([]);
  const [credentials, setCredentials] = useState<UpstreamCredential[]>([]);
  const [projections, setProjections] = useState<ProjectionsResponse | null>(null);
  const [streamEvents, setStreamEvents] = useState<StreamEvent[]>([]);
  const [streamOpen, setStreamOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const results = await Promise.allSettled([
      getAgents(),
      getCalls(100),
      listVirtualKeys(),
      listCredentials(),
      getProjections(),
    ]);

    if (results[0].status === "fulfilled") setAgents(results[0].value);
    if (results[1].status === "fulfilled") setCalls(results[1].value);
    if (results[2].status === "fulfilled") setKeys(results[2].value);
    if (results[3].status === "fulfilled") setCredentials(results[3].value);
    if (results[4].status === "fulfilled") setProjections(results[4].value);

    const firstRejected = results.find(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );
    if (firstRejected) {
      const msg =
        firstRejected.reason instanceof Error
          ? firstRejected.reason.message
          : "Failed to load agent";
      setError(
        msg.toLowerCase().includes("operator") || msg.includes("401")
          ? `Operator API key required: ${msg}. Enter X-Operator-Key in the top bar.`
          : msg,
      );
    } else {
      setError(null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const es = new EventSource(`${API_BASE_URL}/api/stream`);
    es.onmessage = (evt) => {
      try {
        const parsed = JSON.parse(evt.data) as StreamEvent;
        if (parsed.agent_id && parsed.agent_id !== agentId) return;
        setStreamEvents((prev) => [parsed, ...prev].slice(0, 40));
      } catch {
        // ignore malformed SSE frame
      }
    };
    return () => es.close();
  }, [agentId]);

  const agent = useMemo(
    () => agents.find((a) => a.agent_id === agentId) ?? null,
    [agents, agentId],
  );

  const agentCalls = useMemo(() => {
    const cutoff = Date.now() - RANGE_HOURS[timeRange] * 3600_000;
    return calls.filter((c) => {
      if (c.agent_id !== agentId) return false;
      if (!c.timestamp) return true;
      const ms = Date.parse(c.timestamp);
      return Number.isNaN(ms) || ms >= cutoff;
    });
  }, [calls, agentId, timeRange]);

  const agentKeys = useMemo(
    () => keys.filter((k) => k.agent_id === agentId),
    [keys, agentId],
  );

  const agentAnalytics = useMemo<AnalyticsResponse>(() => {
    const modelMap = new Map<string, { calls: number; spend_usd: number }>();
    let totalSpend = 0;
    let totalUnprotected = 0;
    let totalSaved = 0;
    let blockedCount = 0;

    for (const c of agentCalls) {
      totalSpend += Number(c.cost_usd ?? 0);
      totalUnprotected += Number(c.unprotected_cost_usd ?? 0);
      totalSaved += Number(c.saved_usd ?? 0);
      if (c.is_blocked) blockedCount += 1;

      const modelName = c.served_model || c.model || "unknown";
      const cur = modelMap.get(modelName) ?? { calls: 0, spend_usd: 0 };
      cur.calls += 1;
      cur.spend_usd += Number(c.cost_usd ?? 0);
      modelMap.set(modelName, cur);
    }

    const by_model = Array.from(modelMap.entries()).map(([model, v]) => ({
      model,
      calls: v.calls,
      spend_usd: v.spend_usd,
    }));

    return {
      summary: {
        total_spend_usd: totalSpend,
        total_unprotected_usd: totalUnprotected,
        total_saved_usd: totalSaved,
        savings_rate_pct:
          totalUnprotected > 0 ? (totalSaved / totalUnprotected) * 100 : 0,
        total_calls: agentCalls.length,
        blocked_calls: blockedCount,
      },
      timeseries: [],
      by_model,
    };
  }, [agentCalls]);

  const onTogglePause = async () => {
    if (!agent) return;
    setBusy(true);
    setError(null);
    try {
      await savePolicy(agent.agent_id, {
        is_paused: !agent.is_paused,
        budget_limit_usd: agent.budget_limit_usd,
        rate_limit_rpm: agent.rate_limit_rpm,
        breaker_enabled: agent.breaker_enabled,
        auto_downgrade: agent.auto_downgrade,
        allowed_purpose: agent.allowed_purpose,
      });
      setNotice(`${agent.agent_id} ${!agent.is_paused ? "paused" : "resumed"}.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update pause state");
    } finally {
      setBusy(false);
    }
  };

  const onResetBreaker = async () => {
    if (!agent) return;
    setBusy(true);
    setError(null);
    try {
      await resetPolicy(agent.agent_id);
      setNotice(`Circuit breaker reset for ${agent.agent_id}.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset breaker");
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <div className="muted">Loading agent...</div>;
  }

  if (!agent) {
    return (
      <div className="stack">
        <Link to="/" className="btn btn-sm" style={{ width: "fit-content" }}>
          ← All agents
        </Link>
        {error && (
          <div role="alert" className="alert-error">
            {error}
          </div>
        )}
        <SectionCard title="Agent not found">
          <p>
            No policy found for <code className="mono">{agentId}</code>.
          </p>
        </SectionCard>
      </div>
    );
  }

  const statusLabel = agent.is_paused
    ? "❚❚ Paused"
    : agent.circuit_tripped
      ? "▲ Tripped"
      : "● Active";

  const blocked403Count = agentCalls.filter(
    (c) => c.is_blocked && Boolean(c.block_reason?.includes("OFF_SCOPE")),
  ).length;
  const blocked429Count = agentCalls.filter(
    (c) => c.is_blocked && !c.block_reason?.includes("OFF_SCOPE"),
  ).length;

  const agentProj = projections?.by_agent?.[agent.agent_id];
  const spend = Number(agent.spend_usd ?? 0);
  const cap = Number(agent.budget_limit_usd ?? 0);
  const remaining = Math.max(0, cap - spend);
  const pct = cap > 0 ? Math.min(100, (spend / cap) * 100) : 0;

  return (
    <>
      <div className="stack" style={{ gap: 10 }}>
        <Link to="/" className="muted" style={{ fontSize: "0.85rem", width: "fit-content" }}>
          ← All agents
        </Link>
        <header className="row-between">
          <div className="row">
            <h1 className="mono">{agent.agent_id}</h1>
            <span
              className={`pill ${
                agent.is_paused || agent.circuit_tripped ? "pill-coral" : "pill-lime"
              }`}
            >
              {statusLabel}
            </span>
            {agent.enforcement_mode === "shadow" && (
              <span
                className="pill mono"
                style={{
                  background: "rgba(251, 191, 36, 0.14)",
                  borderColor: "var(--neon-amber)",
                  color: "var(--neon-amber)",
                }}
              >
                ⊘ Shadow
              </span>
            )}
          </div>
          <div className="row">
            <div className="row" role="group" aria-label="Time range" style={{ gap: 4 }}>
              {(["1h", "24h", "7d"] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  className={`btn btn-sm${timeRange === r ? " btn-cyan" : ""}`}
                  onClick={() => setTimeRange(r)}
                >
                  {r}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`btn btn-sm ${agent.is_paused ? "btn-lime" : "btn-coral"}`}
              disabled={busy}
              onClick={() => void onTogglePause()}
            >
              {agent.is_paused ? "Resume" : "Pause"}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => void onResetBreaker()}
            >
              Reset
            </button>
          </div>
        </header>
      </div>

      {error && (
        <div role="alert" className="alert-error">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="alert-ok">
          {notice}
        </div>
      )}

      {/* 3 Clean Tabs */}
      <div role="tablist" aria-label="Agent sections" className="row" style={{ gap: 8 }}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "pipeline"}
          className={`btn btn-sm${tab === "pipeline" ? " btn-cyan" : ""}`}
          onClick={() => setTab("pipeline")}
        >
          Flow Pipeline
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "overview"}
          className={`btn btn-sm${tab === "overview" ? " btn-cyan" : ""}`}
          onClick={() => setTab("overview")}
        >
          Overview
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "logs"}
          className={`btn btn-sm${tab === "logs" ? " btn-cyan" : ""}`}
          onClick={() => setTab("logs")}
        >
          Logs ({agentCalls.length})
        </button>
      </div>

      {tab === "pipeline" && (
        <PolicyFlowCanvas
          agent={agent}
          agentKeys={agentKeys}
          credentials={credentials}
          onUpdated={refresh}
        />
      )}

      {tab === "overview" && (
        <div className="stack" style={{ gap: 18 }}>
          <section className="grid-4">
            <MetricCard
              label="Total Spend"
              value={usd(spend)}
              sub={`Without BurnBrake: ${usd(agentAnalytics.summary.total_unprotected_usd)}`}
              accent="cyan"
            />
            <MetricCard
              label="Estimated Savings"
              value={usd(agentAnalytics.summary.total_saved_usd)}
              sub={`${agentAnalytics.summary.savings_rate_pct.toFixed(1)}% saved`}
              accent="lime"
            />
            <MetricCard
              label="Budget left"
              value={cap > 0 ? `$${remaining.toFixed(2)}` : "Uncapped"}
              sub={
                agentProj && agentProj.hours_to_cap_exhaustion !== null
                  ? `${agentProj.hours_to_cap_exhaustion.toFixed(1)}h at current rate`
                  : `${pct.toFixed(0)}% of cap used`
              }
              accent="coral"
            />
            <MetricCard
              label="Rate Limit"
              value={`${agent.rate_limit_rpm} RPM`}
              sub={`${agentCalls.length} recent calls`}
              accent="cyan"
            />
          </section>

          <SectionCard title="Blocked calls breakdown" subtitle="Click a count to jump directly to filtered logs">
            <div className="row" style={{ gap: 10 }}>
              <button
                type="button"
                className="btn btn-sm btn-coral numeric mono"
                onClick={() => {
                  setLogsStatusFilter("403");
                  setTab("logs");
                }}
              >
                403 Off-Scope: {blocked403Count} →
              </button>
              <button
                type="button"
                className="btn btn-sm btn-coral numeric mono"
                onClick={() => {
                  setLogsStatusFilter("429");
                  setTab("logs");
                }}
              >
                429 Loop / Cap: {blocked429Count} →
              </button>
            </div>
          </SectionCard>

          <SectionCard title="Spend vs Cap">
            <div className="stack" style={{ gap: 8 }}>
              <div className="row-between mono numeric" style={{ fontSize: "0.85rem" }}>
                <span>{usd(spend)} spent</span>
                <span>{cap > 0 ? `$${cap.toFixed(2)} cap (${pct.toFixed(0)}%)` : "Uncapped"}</span>
              </div>
              <div
                style={{
                  height: 10,
                  borderRadius: 999,
                  background: "var(--bg-elevated)",
                  border: "1px solid var(--border)",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    width: "100%",
                    height: "100%",
                    transform: `scaleX(${Math.max(spend > 0 ? 0.02 : 0, pct / 100)})`,
                    transformOrigin: "left",
                    background:
                      agent.circuit_tripped || pct >= 100
                        ? "var(--neon-coral)"
                        : pct >= 80
                          ? "var(--neon-cyan)"
                          : "var(--neon-lime)",
                    transition: "transform 220ms ease",
                  }}
                />
              </div>
            </div>
          </SectionCard>

          <SectionCard title="Model breakdown">
            {agentAnalytics.by_model.length === 0 ? (
              <p style={{ fontSize: "0.86rem" }}>No model calls recorded for this agent yet.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Served Model</th>
                      <th className="numeric">Calls</th>
                      <th className="numeric">Spend</th>
                    </tr>
                  </thead>
                  <tbody>
                    {agentAnalytics.by_model.map((m) => (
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
          </SectionCard>

          <SectionCard
            title="Live activity"
            subtitle="Real-time SSE events for this agent"
            right={
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setStreamOpen((v) => !v)}
              >
                {streamOpen ? "Hide" : "Show"}
              </button>
            }
          >
            {streamOpen ? (
              <div className="log-feed" role="log" aria-live="polite">
                {streamEvents.length === 0 ? (
                  <span className="muted">Waiting for live events...</span>
                ) : (
                  streamEvents.map((evt, idx) => (
                    <div
                      key={`${evt.timestamp}-${idx}`}
                      style={{
                        color:
                          evt.type === "blocked" ? "var(--neon-coral)" : "var(--neon-lime)",
                      }}
                    >
                      {evt.log_line || `${evt.type}: ${evt.agent_id ?? ""} ${evt.reason ?? ""}`}
                    </div>
                  ))
                )}
              </div>
            ) : (
              <span className="muted" style={{ fontSize: "0.85rem" }}>
                Collapsed ({streamEvents.length} events buffered). Click Show to watch live stream.
              </span>
            )}
          </SectionCard>
        </div>
      )}

      {tab === "logs" && (
        <CallTracePanel
          calls={agentCalls}
          analytics={agentAnalytics}
          agents={[agent]}
          initialStatusFilter={logsStatusFilter}
        />
      )}
    </>
  );
}
