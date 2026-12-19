import { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import AutopsyRouterChart from "@/components/AutopsyRouterChart";
import WasteChart from "@/components/WasteChart";
import { IconBolt, IconCheck } from "@/components/icons";
import {
  applyFixes,
  getLatestReport,
  runAudit,
  type AuditResult,
  type ReportRecord,
} from "@/lib/api";
import { refreshDashboard, useLiveTelemetry } from "@/lib/liveStore";

function usd(v: number): string {
  return `$${v.toFixed(4)}`;
}

export default function AuditPage() {
  const { agents } = useLiveTelemetry();
  const [agentId, setAgentId] = useState("");
  const [running, setRunning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState(false);
  const [audit, setAudit] = useState<AuditResult | null>(null);
  const [report, setReport] = useState<ReportRecord | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (agents.length > 0 && !agentId) {
      setAgentId(agents[0].agent_id);
    }
  }, [agents, agentId]);

  useEffect(() => {
    if (!agentId) return;
    setApplied(false);
    getLatestReport(agentId)
      .then((res) => setReport(res))
      .catch(() => setReport(null));
  }, [agentId]);

  const onRunAutopsy = async () => {
    if (!agentId || running) return;
    setRunning(true);
    setError(null);
    setApplied(false);
    try {
      const res = await runAudit(agentId, 24);
      setAudit(res);
      const latest = await getLatestReport(agentId).catch(() => null);
      setReport(latest);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run LangGraph autopsy");
    } finally {
      setRunning(false);
    }
  };

  const onApplyFixes = async () => {
    if (!agentId || applying) return;
    setApplying(true);
    setError(null);
    try {
      await applyFixes(agentId);
      setApplied(true);
      await refreshDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to apply policy fixes");
    } finally {
      setApplying(false);
    }
  };

  const wasteUsd = audit?.redundancy_output.total_waste_usd ?? report?.total_waste_usd ?? 0;
  const overspendUsd = audit?.router_output.total_overspend_usd ?? report?.total_overspend_usd ?? 0;
  const totalRecoverable = report?.grand_total_usd ?? wasteUsd + overspendUsd;

  return (
    <div className="animate-bb-fade-up space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-hairline pb-6">
        <div>
          <h1 className="text-[24px] font-semibold tracking-tight text-ink">
            Cost autopsy
          </h1>
          <p className="mt-1 text-[13px] text-muted">
            3-node LangGraph audit (redundancy detector, complexity router, executive report).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Select agent to audit"
            value={agentId}
            onChange={(e) => setAgentId(e.target.value)}
            className="rounded-lg border border-hairline bg-surface px-3 py-2 font-mono text-[13px] text-ink"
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
            disabled={!agentId || running}
            onClick={() => void onRunAutopsy()}
            className="inline-flex min-h-[36px] items-center gap-2 rounded-lg bg-signal px-4 py-2 text-[13px] font-medium text-surface disabled:opacity-40"
          >
            <IconBolt />
            {running ? "Running autopsy..." : "Run autopsy"}
          </button>

          <button
            type="button"
            disabled={!agentId || applying || applied}
            onClick={() => void onApplyFixes()}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-hairline bg-surface px-4 py-2 text-[13px] font-medium text-ink hover:border-ink disabled:opacity-40"
          >
            {applied && <IconCheck />}
            {applied ? "Fixes applied" : applying ? "Applying..." : "Apply fixes"}
          </button>
        </div>
      </header>

      {error && (
        <p role="alert" className="text-[13px] font-medium text-signal">
          {error}
        </p>
      )}

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-card border border-hairline bg-surface p-5">
          <p className="text-[12px] font-medium text-muted">Loop &amp; bloat waste</p>
          <p className="numeric mt-1.5 font-mono text-[20px] font-semibold text-ink">
            {usd(wasteUsd)}
          </p>
        </div>
        <div className="rounded-card border border-hairline bg-surface p-5">
          <p className="text-[12px] font-medium text-muted">Model overspend</p>
          <p className="numeric mt-1.5 font-mono text-[20px] font-semibold text-ink">
            {usd(overspendUsd)}
          </p>
        </div>
        <div className="rounded-card border border-hairline bg-surface p-5">
          <p className="text-[12px] font-medium text-muted">Total recoverable</p>
          <p className="numeric mt-1.5 font-mono text-[20px] font-semibold text-signal">
            {usd(totalRecoverable)}
          </p>
        </div>
      </section>

      {audit && (
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-card border border-hairline bg-surface p-6">
            <WasteChart
              loopWasteUsd={wasteUsd}
              overspendUsd={overspendUsd}
            />
          </div>
          <div className="rounded-card border border-hairline bg-surface p-6">
            <AutopsyRouterChart
              flags={audit.router_output.flags}
              error={audit.router_output.error}
            />
          </div>
        </section>
      )}

      <section className="rounded-card border border-hairline bg-surface p-6">
        <h2 className="text-[16px] font-semibold text-ink">Executive brief</h2>
        {report?.markdown ? (
          <div className="prose prose-sm mt-4 max-w-none text-ink dark:prose-invert">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{report.markdown}</ReactMarkdown>
          </div>
        ) : (
          <p className="mt-3 text-[13px] text-muted">
            Select an agent and click <strong>Run autopsy</strong> to generate a LangGraph cost report.
          </p>
        )}
      </section>
    </div>
  );
}
