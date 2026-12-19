import { useEffect, useState } from "react";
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
  applyPolicyFixes,
  getAgents,
  getLatestReport,
  runAudit,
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
  const [applied, setApplied] = useState(false);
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
    setApplied(false);
    getLatestReport(agentId)
      .then((r) => setReport(r))
      .catch(() => setReport(null));
  }, [agentId]);

  const onRun = async () => {
    if (!agentId || running) return;
    setRunning(true);
    setError(null);
    setNotice(null);
    setApplied(false);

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

  const onApply = async () => {
    if (!agentId) return;
    setError(null);
    try {
      await applyPolicyFixes(agentId);
      setApplied(true);
      setNotice(`Applied recommended breaker and auto-downgrade policy to ${agentId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to apply fixes");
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

  const loopWaste = audit?.redundancy_output.total_waste_usd ?? report?.total_waste_usd ?? 0;
  const overspend = audit?.router_output.total_overspend_usd ?? report?.total_overspend_usd ?? 0;
  const recoverable =
    audit?.report_output?.grand_total_usd ?? report?.grand_total_usd ?? loopWaste + overspend;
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
      name: "Complexity router",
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
          <h1>Multi-Agent Audit</h1>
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

        <SectionCard title="Recommended actions">
          <p style={{ fontSize: "0.88rem" }}>
            Applying fixes enables the semantic loop circuit breaker and turns on complexity-based auto-downgrade for{" "}
            <strong style={{ color: "var(--ink)" }}>{agentId || "the selected agent"}</strong>.
          </p>
          <div className="row">
            <button
              type="button"
              className="btn btn-lime"
              disabled={!agentId || applied}
              onClick={() => void onApply()}
            >
              {applied ? "Fixes applied" : "Apply fixes"}
            </button>
            <button type="button" className="btn" disabled={!markdown} onClick={onDownloadMd}>
              Download Markdown
            </button>
            <button
              type="button"
              className="btn"
              disabled={!audit && !report}
              onClick={() => void onCopyJson()}
            >
              Copy JSON
            </button>
          </div>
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
