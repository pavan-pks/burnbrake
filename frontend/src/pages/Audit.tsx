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
import {
  applyPolicyFixes,
  getAgents,
  getLatestReport,
  runAudit,
  type AgentPolicy,
  type AuditResponse,
  type ReportRecord,
} from "@/lib/api";

type StageStatus = "idle" | "running" | "done";

function usd(v: number): string {
  return `$${Number.isFinite(v) ? v.toFixed(4) : "0.0000"}`;
}

export default function Audit() {
  const [agents, setAgents] = useState<AgentPolicy[]>([]);
  const [agentId, setAgentId] = useState("");
  const [stageState, setStageState] = useState<[StageStatus, StageStatus, StageStatus]>([
    "idle",
    "idle",
    "idle",
  ]);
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
    setStageState(["running", "idle", "idle"]);

    const t1 = setTimeout(() => setStageState(["done", "running", "idle"]), 350);
    const t2 = setTimeout(() => setStageState(["done", "done", "running"]), 750);

    try {
      const res = await runAudit(agentId, 24);
      setAudit(res);
      const latest = await getLatestReport(agentId).catch(() => null);
      if (latest) setReport(latest);
      setStageState(["done", "done", "done"]);
      setNotice(`Completed 3-node LangGraph audit for ${agentId}`);
    } catch (err) {
      setStageState(["idle", "idle", "idle"]);
      setError(err instanceof Error ? err.message : "Audit failed");
    } finally {
      clearTimeout(t1);
      clearTimeout(t2);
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
    const md = report?.markdown || audit?.report_markdown || "";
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
  const recoverable = report?.grand_total_usd ?? audit?.grand_total_usd ?? loopWaste + overspend;
  const markdown = report?.markdown || audit?.report_markdown || "";

  const wasteChartData = [
    { category: "Duplicate loops", usd: Number(loopWaste.toFixed(4)) },
    { category: "Overprovisioned models", usd: Number(overspend.toFixed(4)) },
  ];

  const STAGES = [
    {
      num: "01",
      name: "Redundancy detector",
      desc: "Scans 24h calls with bounded pgvector cosine similarity to isolate repeated loop pairs.",
      status: stageState[0],
    },
    {
      num: "02",
      name: "Complexity router",
      desc: "Scores non-duplicate expensive calls (1-10) via Groq/Gemini without double-counting.",
      status: stageState[1],
    },
    {
      num: "03",
      name: "Report generator",
      desc: "Writes a CFO-ready Markdown brief with dollar impact and recommended policy fixes.",
      status: stageState[2],
    },
  ];

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Orchestration and CFO audit</h1>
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
            className="btn btn-primary"
            disabled={!agentId || running}
            onClick={() => void onRun()}
          >
            {running ? "Running audit..." : "Run Audit"}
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

      {/* 3-Node LangGraph Pipeline */}
      <ol className="pipeline" aria-label="LangGraph audit pipeline">
        {STAGES.map((st) => (
          <li
            key={st.num}
            className={`stage${
              st.status === "running"
                ? " stage-active"
                : st.status === "done"
                  ? " stage-done"
                  : ""
            }`}
          >
            <div className="row-between">
              <span className="mono" style={{ fontSize: "0.8rem", fontWeight: 500 }}>
                Node {st.num}
              </span>
              <span className="tag">
                {st.status === "running"
                  ? "Running"
                  : st.status === "done"
                    ? "Complete"
                    : "Idle"}
              </span>
            </div>
            <h3 style={{ marginTop: 8 }}>{st.name}</h3>
            <p style={{ marginTop: 6, fontSize: "0.875rem" }}>{st.desc}</p>
          </li>
        ))}
      </ol>

      {/* CFO Financial Summary */}
      <section className="grid-3">
        <div className="stat">
          <div className="stat-label">Loop and bloat waste</div>
          <div className="stat-value numeric">{usd(loopWaste)}</div>
        </div>
        <div className="stat">
          <div className="stat-label">Overprovisioned model spend</div>
          <div className="stat-value numeric">{usd(overspend)}</div>
        </div>
        <div className="stat">
          <div className="stat-label">Total recoverable</div>
          <div className="stat-value numeric signal">{usd(recoverable)}</div>
        </div>
      </section>

      {/* Waste Chart + Actions */}
      <section className="grid-2">
        <div className="panel">
          <div className="panel-head">
            <h3>Waste breakdown</h3>
            <span className="muted" style={{ fontSize: "0.8rem" }}>
              USD recoverable
            </span>
          </div>
          <div style={{ width: "100%", height: 220 }}>
            <ResponsiveContainer>
              <BarChart data={wasteChartData}>
                <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" />
                <XAxis dataKey="category" tick={{ fontSize: 12, fill: "#5e5c56" }} />
                <YAxis tick={{ fontSize: 12, fill: "#5e5c56" }} />
                <Tooltip />
                <Bar dataKey="usd" name="Recoverable ($)" fill="#c83e26" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="panel stack">
          <h3>Recommended actions</h3>
          <p style={{ fontSize: "0.9rem" }}>
            Applying fixes enables the semantic loop circuit breaker and turns on complexity-based auto-downgrade for{" "}
            <strong style={{ color: "var(--ink)" }}>{agentId || "the selected agent"}</strong>.
          </p>
          <div className="row">
            <button
              type="button"
              className="btn btn-signal"
              disabled={!agentId || applied}
              onClick={() => void onApply()}
            >
              {applied ? "Fixes applied" : "Apply fixes"}
            </button>
            <button
              type="button"
              className="btn"
              disabled={!markdown}
              onClick={onDownloadMd}
            >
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
        </div>
      </section>

      {/* Rendered CFO Brief */}
      <section className="panel stack">
        <h2>CFO executive brief</h2>
        {markdown ? (
          <div className="markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>
          </div>
        ) : (
          <p style={{ fontSize: "0.9rem" }}>
            Choose an agent and click Run Audit to generate a structured cost brief.
          </p>
        )}
      </section>
    </div>
  );
}
