import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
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
import GovernanceGraphCanvas from "@/components/GovernanceGraphCanvas";
import MetricCard from "@/components/MetricCard";
import SectionCard from "@/components/SectionCard";
import { IconPlay } from "@/components/Icons";
import {
  approveInvestigation,
  getAgents,
  getLatestReport,
  investigateAgent,
  runAudit,
  type AgentPolicy,
  type AuditResponse,
  type GovernanceResponse,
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
  const [govResult, setGovResult] = useState<GovernanceResponse | null>(null);
  const [running, setRunning] = useState(false);
  const [approving, setApproving] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);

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
    setGovResult(null);
    setAudit(null);
    setError(null);
    getLatestReport(agentId)
      .then((r) => setReport(r))
      .catch(() => setReport(null));
  }, [agentId]);

  const onRunPipeline = async () => {
    if (!agentId || running) return;
    setRunning(true);
    setError(null);
    try {
      const [auditRes, govRes] = await Promise.all([
        runAudit(agentId, 24),
        investigateAgent(agentId, 1440, govResult?.thread_id),
      ]);
      setAudit(auditRes);
      setGovResult(govRes);
      const latest = await getLatestReport(agentId).catch(() => null);
      if (latest) setReport(latest);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Audit & investigation failed");
    } finally {
      setRunning(false);
    }
  };

  const onApproveGovernance = async (approved: boolean) => {
    if (!govResult?.thread_id || approving) return;
    setApproving(approved ? "approve" : "reject");
    setError(null);
    try {
      const res = await approveInvestigation(
        govResult.thread_id,
        approved,
        approved ? "Approved via Cost Audit" : "Rejected via Cost Audit",
      );
      setGovResult(res);
      const refreshed = await getAgents().catch(() => null);
      if (refreshed) setAgents(refreshed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit approval decision");
    } finally {
      setApproving(null);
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
    const payload = { audit: audit ?? report, governance: govResult };
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
    } catch {
      setError("Could not copy JSON");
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

  const wasteChartData = [
    { category: "Duplicate loops", usd: Number(loopWaste.toFixed(4)) },
    { category: "Overprovisioned models", usd: Number(overspend.toFixed(4)) },
  ];

  const markdown = audit?.report_output?.markdown || report?.markdown || "";

  const dedupedNodes = useMemo(
    () =>
      (govResult?.nodes_visited ?? []).filter(
        (node, idx, arr) => idx === 0 || node !== arr[idx - 1],
      ),
    [govResult],
  );

  const isNoOpProposal = Boolean(
    govResult?.proposal?.patch_type === "budget_cap" &&
      govResult.proposal.proposed_budget_cap_usd != null &&
      selectedAgent &&
      Math.abs(govResult.proposal.proposed_budget_cap_usd - selectedAgent.budget_limit_usd) < 1e-4,
  );

  return (
    <>
      <header className="row-between" style={{ flexWrap: "wrap", gap: 12 }}>
        <div>
          <h1>Closed-Loop Cost Audit &amp; Governance</h1>
          <p>
            Run the pgvector cost autopsy, triage severity, simulate policy fixes, and approve patches with LangGraph.
          </p>
        </div>
        <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
          {govResult && (
            <>
              <span
                className={`pill ${
                  govResult.severity === "healthy"
                    ? "pill-lime"
                    : govResult.severity === "scope_drift"
                      ? "pill-amber"
                      : "pill-red"
                }`}
              >
                {govResult.severity}
              </span>
              <span className="pill numeric mono">
                Verifier Retries: {govResult.verifier_retries}
              </span>
            </>
          )}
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
            onClick={() => void onRunPipeline()}
          >
            <IconPlay />
            <span>{running ? "Running pipeline..." : "Run Audit & Investigate"}</span>
          </button>
        </div>
      </header>

      {error && (
        <div role="alert" className="alert-error">
          {error}
        </div>
      )}

      <GovernanceGraphCanvas
        agentId={agentId}
        auditDone={Boolean(audit)}
        auditMs={audit?.trace?.total_ms}
        govResult={govResult}
        running={running}
      />

      {govResult && (
        <div className="card row-between" style={{ padding: "10px 16px", flexWrap: "wrap", gap: 8 }}>
          <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
            {dedupedNodes.map((node, idx) => (
              <span key={`${node}-${idx}`} className="row" style={{ gap: 6 }}>
                <span className="pill mono" style={{ fontSize: "0.78rem" }}>
                  {node}
                </span>
                {idx < dedupedNodes.length - 1 && (
                  <span className="muted" aria-hidden="true">→</span>
                )}
              </span>
            ))}
          </div>
          <div className="row" style={{ gap: 8 }}>
            {audit?.trace && (
              <span className="pill pill-lime numeric mono">
                Autopsy: {audit.trace.total_ms.toFixed(1)} ms
              </span>
            )}
            <span className="mono muted" style={{ fontSize: "0.78rem" }}>
              thread: {govResult.thread_id}
            </span>
          </div>
        </div>
      )}

      <section className="grid-3">
        <MetricCard label="Loop and bloat waste" value={usd(loopWaste)} accent="cyan" />
        <MetricCard label="Overprovisioned model spend" value={usd(overspend)} accent="coral" />
        <MetricCard label="Total recoverable" value={usd(recoverable)} accent="lime" />
      </section>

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
              <Bar
                dataKey="usd"
                name="Recoverable ($)"
                fill="#fb7185"
                radius={[4, 4, 0, 0]}
                animationDuration={650}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </SectionCard>

      {govResult?.interrupted && govResult.proposal && !isNoOpProposal && (
        <SectionCard
          title="Human-in-the-Loop Approval Required"
          subtitle="Verified LangGraph PolicyPatchProposal awaiting operator decision"
          right={<span className="pill pill-amber mono">{govResult.proposal.patch_type}</span>}
        >
          <div style={{ display: "grid", gap: 10 }}>
            <p style={{ margin: 0, fontSize: "0.86rem" }}>{govResult.proposal.rationale}</p>
            <div className="row" style={{ gap: 16, flexWrap: "wrap", fontSize: "0.82rem" }}>
              {govResult.proposal.proposed_budget_cap_usd != null && (
                <span className="mono numeric">
                  Current Cap: {usd(selectedAgent?.budget_limit_usd ?? 0)} → Proposed Cap:{" "}
                  <strong>{usd(govResult.proposal.proposed_budget_cap_usd)}</strong>
                </span>
              )}
              {govResult.proposal.proposed_purpose && (
                <span className="mono">
                  Proposed Purpose: <strong>{govResult.proposal.proposed_purpose}</strong>
                </span>
              )}
              <span className="mono numeric">
                Est. Saved: <strong>{usd(govResult.proposal.estimated_savings_usd)}</strong>
              </span>
              <span className="mono numeric">
                False-Block Risk: <strong>{govResult.proposal.estimated_false_blocks}</strong>
              </span>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <button
                type="button"
                className="btn btn-sm btn-lime"
                disabled={Boolean(approving)}
                onClick={() => void onApproveGovernance(true)}
              >
                {approving === "approve" ? "Approving..." : "Approve"}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-red"
                disabled={Boolean(approving)}
                onClick={() => void onApproveGovernance(false)}
              >
                {approving === "reject" ? "Rejecting..." : "Reject"}
              </button>
            </div>
          </div>
        </SectionCard>
      )}

      {govResult && !govResult.interrupted && govResult.approved !== null && (
        <div className="card row-between" style={{ padding: "12px 16px", fontSize: "0.82rem" }}>
          <div className="row" style={{ gap: 10 }}>
            <span className={`pill ${govResult.approved ? "pill-lime" : "pill-red"}`}>
              Status: {govResult.resolution_status}
            </span>
            {govResult.approved && agentId && (
              <Link
                to={`/agents/${encodeURIComponent(agentId)}`}
                className="btn btn-sm btn-cyan"
              >
                View Updated Policy →
              </Link>
            )}
          </div>
          {govResult.rejected_signatures.length > 0 && (
            <span className="mono muted">
              Rejected persisted: {govResult.rejected_signatures.join(", ")}
            </span>
          )}
        </div>
      )}

      <SectionCard
        title="CFO executive brief"
        subtitle="Structured cost incident report"
        right={
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className="btn btn-sm" disabled={!markdown} onClick={onDownloadMd}>
              Download Markdown
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!audit && !report && !govResult}
              onClick={() => void onCopyJson()}
            >
              Copy JSON
            </button>
          </div>
        }
      >
        {!markdown && !audit && !govResult ? (
          <p className="muted" style={{ fontSize: "0.86rem", margin: 0 }}>
            Choose an agent and click <strong>Run Audit &amp; Investigate</strong> to generate an incident brief.
          </p>
        ) : (
          <div style={{ display: "grid", gap: 12 }}>
            <div
              className="row-between"
              style={{
                flexWrap: "wrap",
                gap: 10,
                padding: "10px 12px",
                background: "var(--bg)",
                border: "1px solid var(--border)",
                borderRadius: "var(--radius-sm)",
              }}
            >
              <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
                <span className="mono" style={{ fontWeight: 600, fontSize: "0.84rem" }}>
                  {agentId || "—"}
                </span>
                <span
                  className={`pill ${
                    govResult?.severity === "healthy"
                      ? "pill-lime"
                      : govResult?.severity === "scope_drift"
                        ? "pill-amber"
                        : recoverable > 0 || govResult?.severity === "loop_storm"
                          ? "pill-red"
                          : "pill-lime"
                  }`}
                >
                  {govResult?.severity ?? (recoverable > 0 ? "action_needed" : "healthy")}
                </span>
              </div>
              <div className="row" style={{ gap: 14, flexWrap: "wrap", fontSize: "0.8rem" }}>
                <span className="mono numeric">
                  Recoverable: <strong>{usd(recoverable)}</strong>
                </span>
                <span className="mono muted">
                  {report?.created_at
                    ? new Date(report.created_at).toLocaleString()
                    : "Live session"}
                </span>
              </div>
            </div>

            <div style={{ display: "grid", gap: 6 }}>
              {[
                {
                  label: "Duplicate Loops",
                  detail: `${audit?.redundancy_output.flags.length ?? 0} redundancy flags (${audit?.redundancy_output.bloat_flags_count ?? 0} bloat)`,
                  amount: usd(loopWaste),
                  flagged: loopWaste > 0,
                  chip: loopWaste > 0 ? "Waste" : "Clean",
                },
                {
                  label: "Overprovisioned Models",
                  detail: `${audit?.router_output.flags.length ?? 0} low-complexity frontier calls`,
                  amount: usd(overspend),
                  flagged: overspend > 0,
                  chip: overspend > 0 ? "Overspend" : "Optimal",
                },
                {
                  label: "Quadratic History Risk",
                  detail: "30-step loop compounds ~9x vs. 10-step context",
                  amount: selectedAgent?.breaker_enabled ? "Protected" : "Exposed",
                  flagged: !selectedAgent?.breaker_enabled,
                  chip: selectedAgent?.breaker_enabled ? "Breaker On" : "Breaker Off",
                },
              ].map((row) => (
                <div
                  key={row.label}
                  className="row-between"
                  style={{
                    padding: "8px 12px",
                    border: "1px solid var(--border)",
                    borderRadius: "var(--radius-sm)",
                    gap: 10,
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ display: "grid", gap: 2 }}>
                    <strong style={{ fontSize: "0.84rem" }}>{row.label}</strong>
                    <span className="muted" style={{ fontSize: "0.78rem" }}>
                      {row.detail}
                    </span>
                  </div>
                  <div className="row" style={{ gap: 10 }}>
                    <span className="mono numeric" style={{ fontSize: "0.84rem", fontWeight: 600 }}>
                      {row.amount}
                    </span>
                    <span className={`pill ${row.flagged ? "pill-amber" : "pill-lime"}`}>
                      {row.chip}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {markdown && (
              <details>
                <summary className="mono" style={{ cursor: "pointer", fontSize: "0.8rem" }}>
                  View Raw Brief
                </summary>
                <div className="markdown" style={{ marginTop: 10 }}>
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>
                </div>
              </details>
            )}
          </div>
        )}
      </SectionCard>
    </>
  );
}
