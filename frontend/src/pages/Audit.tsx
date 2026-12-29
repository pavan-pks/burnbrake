import { useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import MetricCard from "@/components/MetricCard";
import SectionCard from "@/components/SectionCard";
import { IconPlay } from "@/components/Icons";
import {
  getAgents,
  getLatestReport,
  runAudit,
  savePolicy,
  type AgentPolicy,
  type AuditResponse,
  type ReportRecord,
} from "@/lib/api";

function usd(v: number): string {
  return `$${Number.isFinite(v) ? v.toFixed(4) : "0.0000"}`;
}

export default function Audit() {
  const [agents, setAgents] = useState<AgentPolicy[]>([]);
  const [agentId, setAgentId] = useState("");
  const [audit, setAudit] = useState<AuditResponse | null>(null);
  const [report, setReport] = useState<ReportRecord | null>(null);
  const [running, setRunning] = useState(false);
  const [merging, setMerging] = useState(false);
  const [discarded, setDiscarded] = useState(false);
  const [decisions, setDecisions] = useState<Record<string, boolean>>({
    breaker_enabled: true,
    auto_downgrade: true,
    budget_limit_usd: false,
  });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    getAgents()
      .then((list) => {
        setAgents(list);
        if (list.length > 0) setAgentId(list[0].agent_id);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!agentId) return;
    setDiscarded(false);
    setDecisions({
      breaker_enabled: true,
      auto_downgrade: true,
      budget_limit_usd: false,
    });
    getLatestReport(agentId)
      .then((r) => setReport(r))
      .catch(() => setReport(null));
  }, [agentId]);

  const onRun = async () => {
    if (!agentId || running) return;
    setRunning(true);
    setError(null);
    setNotice(null);
    setDiscarded(false);
    setDecisions({
      breaker_enabled: true,
      auto_downgrade: true,
      budget_limit_usd: false,
    });

    try {
      const res = await runAudit(agentId, 24);
      setAudit(res);
      const latest = await getLatestReport(agentId).catch(() => null);
      if (latest) setReport(latest);
      const msLabel = res.trace ? ` in ${res.trace.total_ms.toFixed(1)} ms` : "";
      setNotice(`Completed 3-node LangGraph audit for ${agentId}${msLabel}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Audit failed");
    } finally {
      setRunning(false);
    }
  };

  const selectedAgent = useMemo(
    () => agents.find((a) => a.agent_id === agentId) ?? null,
    [agents, agentId],
  );

  const loopWaste = audit?.redundancy_output.total_waste_usd ?? report?.total_waste_usd ?? 0;
  const overspend = audit?.router_output.total_overspend_usd ?? report?.total_overspend_usd ?? 0;
  const recoverable =
    audit?.report_output?.grand_total_usd ?? report?.grand_total_usd ?? loopWaste + overspend;

  const proposedChanges = useMemo(() => {
    if (!selectedAgent) return [];
    const currentCap = Number(selectedAgent.budget_limit_usd ?? 1);
    const tightenedCap = Math.max(
      0.5,
      Number((Math.max(selectedAgent.spend_usd || 0, 0.25) * 2).toFixed(2)),
    );
    const proposedCap = tightenedCap < currentCap ? tightenedCap : Math.max(0.5, Number((currentCap * 0.8).toFixed(2)));

    return [
      {
        field: "breaker_enabled" as const,
        label: "Loop Breaker",
        currentVal: selectedAgent.breaker_enabled ? "On" : "Off",
        proposedVal: "On",
        reason: `${audit?.redundancy_output.flags.length ?? 0} loop/bloat flags detected`,
        savings: usd(loopWaste),
        applyPatch: { breaker_enabled: true },
      },
      {
        field: "auto_downgrade" as const,
        label: "Fast-Path Downgrade",
        currentVal: selectedAgent.auto_downgrade ? "On" : "Off",
        proposedVal: "On",
        reason: `${audit?.router_output.flags.length ?? 0} overprovisioned calls`,
        savings: usd(overspend),
        applyPatch: { auto_downgrade: true },
      },
      {
        field: "budget_limit_usd" as const,
        label: "Budget Cap",
        currentVal: `$${currentCap.toFixed(2)}`,
        proposedVal: `$${proposedCap.toFixed(2)}`,
        reason: "Tighten cap around observed spend headroom",
        savings: "Cap risk",
        applyPatch: { budget_limit_usd: proposedCap },
      },
    ];
  }, [selectedAgent, audit, loopWaste, overspend]);

  const acceptedCount = proposedChanges.filter((c) => Boolean(decisions[c.field])).length;

  const onMergeSelected = async () => {
    if (!selectedAgent || acceptedCount === 0) return;
    setMerging(true);
    setError(null);
    try {
      let nextPolicy = {
        is_paused: selectedAgent.is_paused,
        budget_limit_usd: selectedAgent.budget_limit_usd,
        rate_limit_rpm: selectedAgent.rate_limit_rpm,
        breaker_enabled: selectedAgent.breaker_enabled,
        auto_downgrade: selectedAgent.auto_downgrade,
        allowed_purpose: selectedAgent.allowed_purpose,
        enforcement_mode: selectedAgent.enforcement_mode ?? "enforce",
        fail_mode: selectedAgent.fail_mode ?? "open",
      };
      for (const ch of proposedChanges) {
        if (decisions[ch.field]) {
          nextPolicy = { ...nextPolicy, ...ch.applyPatch };
        }
      }
      await savePolicy(selectedAgent.agent_id, nextPolicy);
      const refreshed = await getAgents();
      setAgents(refreshed);
      setNotice(`Merged ${acceptedCount} policy change(s) into ${selectedAgent.agent_id}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to merge policy changes");
    } finally {
      setMerging(false);
    }
  };

  const onDownloadMd = () => {
    const md = audit?.report_output?.markdown || report?.markdown || "";
    if (!md) return;
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `burnbrake-audit-${agentId}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const onCopyJson = async () => {
    const payload = audit ?? report;
    if (!payload) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setNotice("Copied audit JSON");
    } catch {
      setError("Could not copy JSON");
    }
  };

  const markdown = audit?.report_output?.markdown || report?.markdown || "";

  const wasteChartData = [
    { category: "Duplicate loops", usd: Number(loopWaste.toFixed(4)) },
    { category: "Overprovisioned models", usd: Number(overspend.toFixed(4)) },
  ];

  const traceByNode = new Map(
    (audit?.trace?.nodes ?? []).map((n) => [n.node, n]),
  );

  const STAGES = [
    {
      num: "01",
      key: "redundancy_detector",
      name: "Redundancy detector",
      desc: "Scans 24h calls with bounded pgvector cosine similarity to isolate repeated loop pairs.",
    },
    {
      num: "02",
      key: "model_router",
      name: "Complexity Auditor",
      desc: "Scores non-duplicate expensive calls (1-10) via Groq/Gemini without double-counting.",
    },
    {
      num: "03",
      key: "report_generator",
      name: "Report generator",
      desc: "Writes a CFO-ready Markdown brief with dollar impact and recommended policy fixes.",
    },
  ];

  return (
    <>
      <header className="row-between">
        <div>
          <h1>Cost Audit</h1>
          <p>
            Run the 3-node LangGraph workflow to quantify wasted spend and apply fixes in one click.
          </p>
        </div>
        <div className="row">
          <select
            aria-label="Select agent"
            className="select mono"
            style={{ width: "auto", minWidth: 180 }}
            value={agentId}
            onChange={(e) => setAgentId(e.target.value)}
          >
            {agents.length === 0 ? (
              <option value="">No agents registered</option>
            ) : (
              agents.map((a) => (
                <option key={a.agent_id} value={a.agent_id}>
                  {a.agent_id}
                </option>
              ))
            )}
          </select>
          <button
            type="button"
            className="btn btn-cyan"
            disabled={!agentId || running}
            onClick={() => void onRun()}
          >
            <IconPlay />
            <span>{running ? "Running audit..." : "Run Audit"}</span>
          </button>
        </div>
      </header>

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

      {audit?.trace && (
        <div className="row-between card" style={{ padding: "12px 18px" }}>
          <span className="mono" style={{ fontSize: "0.82rem", color: "var(--ink-secondary)" }}>
            LangGraph execution trace
          </span>
          <span className="pill pill-lime numeric mono">
            Total runtime: {audit.trace.total_ms.toFixed(1)} ms
          </span>
        </div>
      )}

      <ol className="pipeline" aria-label="LangGraph audit pipeline">
        {STAGES.map((st) => {
          const nodeTrace = traceByNode.get(st.key);
          const status = running
            ? "running"
            : nodeTrace
              ? nodeTrace.status === "error"
                ? "error"
                : "done"
              : "idle";
          return (
            <li
              key={st.num}
              className={`stage${
                status === "running"
                  ? " stage-active"
                  : status === "done"
                    ? " stage-done"
                    : ""
              }`}
            >
              <div className="row-between">
                <span className="mono" style={{ fontSize: "0.8rem", fontWeight: 500 }}>
                  Node {st.num}
                </span>
                <span
                  className={`pill ${
                    status === "running"
                      ? "pill-cyan"
                      : status === "done"
                        ? "pill-lime"
                        : status === "error"
                          ? "pill-coral"
                          : ""
                  }`}
                >
                  {status === "running"
                    ? "Running"
                    : status === "done"
                      ? "OK"
                      : status === "error"
                        ? "Error"
                        : "Idle"}
                </span>
              </div>
              <h3 style={{ marginTop: 8 }}>{st.name}</h3>
              <p style={{ marginTop: 6, fontSize: "0.85rem" }}>{st.desc}</p>
              {nodeTrace?.error && (
                <p style={{ marginTop: 6, fontSize: "0.78rem", color: "var(--neon-coral)" }}>
                  {nodeTrace.error}
                </p>
              )}
            </li>
          );
        })}
      </ol>

      <section className="grid-3">
        <MetricCard label="Loop and bloat waste" value={usd(loopWaste)} accent="cyan" />
        <MetricCard label="Overprovisioned model spend" value={usd(overspend)} accent="coral" />
        <MetricCard label="Total recoverable" value={usd(recoverable)} accent="lime" />
      </section>

      <section className="grid-2">
        <SectionCard title="Waste breakdown" subtitle="Recoverable USD by root cause">
          <div style={{ width: "100%", height: 220 }}>
            <ResponsiveContainer>
              <BarChart data={wasteChartData}>
                <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
                <XAxis dataKey="category" tick={{ fontSize: 12, fill: "#7c8aa0" }} />
                <YAxis tick={{ fontSize: 12, fill: "#7c8aa0" }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#0e121a",
                    border: "1px solid rgba(255,255,255,0.14)",
                    borderRadius: "8px",
                    color: "#f1f5f9",
                  }}
                />
                <Bar dataKey="usd" name="Recoverable ($)" fill="#fb7185" radius={[4, 4, 0, 0]} animationDuration={650} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>

        <SectionCard
          title="Proposed Policy Changes (Diff / Merge)"
          subtitle={
            selectedAgent
              ? `Review and merge selected rules into ${selectedAgent.agent_id}`
              : "Select an agent to review policy diffs"
          }
          right={
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn btn-sm" disabled={!markdown} onClick={onDownloadMd}>
                Download Markdown
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!audit && !report}
                onClick={() => void onCopyJson()}
              >
                Copy JSON
              </button>
            </div>
          }
        >
          {!selectedAgent || discarded ? (
            <p style={{ fontSize: "0.86rem" }}>
              {discarded
                ? "Proposed changes discarded. Run Audit again to regenerate."
                : "No agent selected."}
            </p>
          ) : (
            <div className="stack" style={{ gap: 12 }}>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Field</th>
                      <th>Current → Proposed</th>
                      <th>Reason & Savings</th>
                      <th style={{ textAlign: "right" }}>Decision</th>
                    </tr>
                  </thead>
                  <tbody>
                    {proposedChanges.map((ch) => {
                      const accepted = Boolean(decisions[ch.field]);
                      return (
                        <tr key={ch.field}>
                          <td style={{ fontWeight: 600, color: "var(--ink)" }}>{ch.label}</td>
                          <td className="mono numeric" style={{ fontSize: "0.8rem" }}>
                            <span
                              style={{
                                color: "var(--neon-coral)",
                                background: "var(--neon-coral-soft)",
                                padding: "2px 6px",
                                borderRadius: 4,
                              }}
                            >
                              {ch.currentVal}
                            </span>{" "}
                            →{" "}
                            <span
                              style={{
                                color: "var(--neon-lime)",
                                background: "var(--neon-lime-soft)",
                                padding: "2px 6px",
                                borderRadius: 4,
                              }}
                            >
                              {ch.proposedVal}
                            </span>
                          </td>
                          <td style={{ fontSize: "0.8rem" }}>
                            <div>{ch.reason}</div>
                            <div className="mono numeric muted">{ch.savings}</div>
                          </td>
                          <td style={{ textAlign: "right" }}>
                            <div className="row" style={{ justifyContent: "flex-end", gap: 4 }}>
                              <button
                                type="button"
                                className={`btn btn-sm${accepted ? " btn-lime" : ""}`}
                                onClick={() =>
                                  setDecisions((d) => ({ ...d, [ch.field]: true }))
                                }
                              >
                                Accept
                              </button>
                              <button
                                type="button"
                                className={`btn btn-sm${!accepted ? " btn-cyan" : ""}`}
                                onClick={() =>
                                  setDecisions((d) => ({ ...d, [ch.field]: false }))
                                }
                              >
                                Keep mine
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="row-between">
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={merging}
                  onClick={() => setDiscarded(true)}
                >
                  Discard
                </button>
                <button
                  type="button"
                  className="btn btn-lime"
                  disabled={merging || acceptedCount === 0}
                  onClick={() => void onMergeSelected()}
                >
                  {merging
                    ? "Merging..."
                    : `Merge ${acceptedCount} selected changes`}
                </button>
              </div>
            </div>
          )}
        </SectionCard>
      </section>

      <SectionCard title="CFO executive brief">
        {markdown ? (
          <div className="markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>
          </div>
        ) : (
          <p style={{ fontSize: "0.88rem" }}>
            Choose an agent and click Run Audit to generate a structured cost brief.
          </p>
        )}
      </SectionCard>
    </>
  );
}
