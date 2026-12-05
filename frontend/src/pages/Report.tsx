import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import ModelSpendChart from "@/components/ModelSpendChart";
import SavingsCard from "@/components/SavingsCard";
import WasteChart from "@/components/WasteChart";
import {
  IconAlert,
  IconArrowRight,
  IconCheck,
  IconRefresh,
  IconX,
} from "@/components/icons";
import {
  applyFixes,
  getAgents,
  getLatestReport,
  resetPolicy,
  type ReportRecord,
} from "@/lib/api";
import { useLiveTelemetry } from "@/lib/liveStore";

const DEFAULT_AGENTS = ["research-bot", "summary-bot"];

type Protection = "off" | "applied" | "resetting";

type LoadState =
  | { kind: "loading" }
  | { kind: "ready"; report: ReportRecord | null }
  | { kind: "error"; message: string };

function usd(value: number): string {
  return `$${value.toFixed(4)}`;
}

export default function ReportPage() {
  const { analytics } = useLiveTelemetry();
  const [agents, setAgents] = useState<string[]>(DEFAULT_AGENTS);
  const [agent, setAgent] = useState<string>(DEFAULT_AGENTS[0]);
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [protection, setProtection] = useState<Protection>("off");
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    getAgents()
      .then((list) => {
        if (list.length > 0) {
          const ids = list.map((a) => a.agent_id);
          setAgents(ids);
          setAgent((prev) => (ids.includes(prev) ? prev : ids[0]));
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    setProtection("off");
    setConfirmReset(false);

    getLatestReport(agent)
      .then((report) => {
        if (!cancelled) setState({ kind: "ready", report });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setState({
            kind: "error",
            message:
              error instanceof Error ? error.message : "Report unavailable",
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [agent]);

  useEffect(() => {
    if (!confirmReset) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setConfirmReset(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [confirmReset]);

  const onApply = useCallback(async () => {
    try {
      await applyFixes(agent);
      setProtection("applied");
    } catch {
      setProtection("off");
    }
  }, [agent]);

  const onReset = useCallback(async () => {
    setProtection("resetting");
    try {
      await resetPolicy(agent);
      setProtection("off");
    } catch {
      setProtection("applied");
    } finally {
      setConfirmReset(false);
    }
  }, [agent]);

  const report = state.kind === "ready" ? state.report : null;
  const total = report
    ? report.grand_total_usd ||
      report.total_waste_usd + report.total_overspend_usd
    : 0;

  return (
    <div className="animate-bb-fade-up space-y-10">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-hairline pb-6">
        <div className="space-y-1">
          <h1 className="min-w-0 break-words text-[24px] font-semibold leading-[32px] tracking-[-0.02em] text-ink">
            Cost autopsy report
          </h1>
          <p className="text-[14px] leading-[20px] text-muted">
            Executive waste breakdown, one-click tier remediation, and exportable savings telemetry.
          </p>
        </div>

        <Link
          to="/audit"
          className="inline-flex min-h-[36px] items-center gap-2 rounded-lg border border-hairline bg-surface px-3.5 py-2 text-[13px] font-medium text-ink transition-colors hover:border-muted active:translate-y-px"
        >
          Open cost audit
          <IconArrowRight />
        </Link>
      </header>

      {/* Agent Selector + Protection Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div
          role="tablist"
          aria-label="Agent"
          className="flex flex-wrap items-center gap-2"
        >
          {agents.map((option) => {
            const selected = option === agent;
            return (
              <button
                key={option}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setAgent(option)}
                className={`min-h-[36px] rounded-lg border px-3 py-1.5 font-mono text-[13px] leading-[20px] transition-colors active:translate-y-px ${
                  selected
                    ? "border-ink bg-ink text-surface"
                    : "border-hairline bg-surface text-muted hover:border-muted hover:text-ink"
                }`}
              >
                {option}
              </button>
            );
          })}
        </div>

        {report && (
          <div className="flex items-center gap-2">
            {protection === "applied" ? (
              <div className="reveal-trigger flex items-center gap-2">
                <span className="inline-flex min-h-[36px] items-center gap-2 rounded-lg border border-hairline bg-surface px-4 py-2 text-[13px] font-medium leading-[20px] text-ink">
                  <IconCheck />
                  Protection active
                </span>
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="reveal inline-flex min-h-[36px] items-center gap-2 rounded-lg border border-hairline bg-surface px-3 py-2 text-[13px] leading-[20px] text-muted transition-colors hover:text-ink active:translate-y-px"
                >
                  <IconRefresh />
                  Reset
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onApply}
                className="inline-flex min-h-[36px] items-center gap-2 rounded-lg bg-signal px-5 py-2 text-[13px] font-medium leading-[20px] text-surface transition-colors hover:bg-signal/90 active:translate-y-px disabled:bg-hairline disabled:text-muted"
              >
                Apply fixes
              </button>
            )}
          </div>
        )}
      </div>

      {/* Executive KPI Strip */}
      <section aria-label="Report summary">
        <dl className="grid grid-cols-2 gap-4 rounded-card border border-hairline bg-surface p-6 sm:grid-cols-4">
          <div className="min-w-0">
            <dt className="text-[12px] text-muted">Recoverable waste</dt>
            <dd
              className={`numeric mt-1 font-mono text-[20px] font-semibold ${
                total > 0 ? "text-signal" : "text-ink"
              }`}
            >
              {report ? usd(total) : "$0.0000"}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[12px] text-muted">Loop waste</dt>
            <dd className="numeric mt-1 font-mono text-[20px] font-semibold text-ink">
              {report ? usd(report.total_waste_usd) : "$0.0000"}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[12px] text-muted">Model overspend</dt>
            <dd className="numeric mt-1 font-mono text-[20px] font-semibold text-ink">
              {report ? usd(report.total_overspend_usd) : "$0.0000"}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[12px] text-muted">Fleet prevented</dt>
            <dd className="numeric mt-1 font-mono text-[20px] font-semibold text-ink">
              {analytics?.total_saved_usd !== null &&
              analytics?.total_saved_usd !== undefined
                ? usd(analytics.total_saved_usd)
                : "$0.0000"}
            </dd>
          </div>
        </dl>
      </section>

      {/* Visual Breakdown Graphs */}
      <section aria-label="Cost breakdown charts" className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <WasteChart
          loopWasteUsd={report ? report.total_waste_usd : null}
          overspendUsd={report ? report.total_overspend_usd : null}
        />
        <div className="rounded-panel border border-hairline bg-surface p-6">
          <ModelSpendChart tiers={analytics?.tiers ?? []} />
        </div>
      </section>

      {/* Narrative Brief + Shareable Savings Card */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
        <section
          aria-labelledby="brief-heading"
          className="rounded-card border border-hairline bg-surface p-6 lg:col-span-7"
        >
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2 border-b border-hairline pb-4">
            <h2 id="brief-heading" className="text-[18px] font-semibold text-ink">
              Autopsy brief: <span className="font-mono">{agent}</span>
            </h2>
            {report?.created_at && (
              <span className="font-mono text-[12px] text-muted">
                {new Date(report.created_at).toLocaleString()}
              </span>
            )}
          </div>

          {state.kind === "loading" && (
            <p className="text-[14px] leading-[20px] text-muted">Loading report.</p>
          )}

          {state.kind === "error" && (
            <p className="flex items-center gap-2 text-[14px] leading-[20px] text-signal">
              <IconAlert />
              {state.message}
            </p>
          )}

          {state.kind === "ready" && !report && (
            <div className="space-y-4 py-4">
              <p className="text-[14px] leading-[20px] text-muted">
                No report generated for <span className="font-mono text-ink">{agent}</span> yet.
              </p>
              <Link
                to="/audit"
                className="inline-flex min-h-[36px] items-center gap-2 rounded-lg bg-ink px-4 py-2 text-[13px] font-medium text-surface transition-opacity hover:opacity-90"
              >
                Run autopsy in Cost audit
                <IconArrowRight />
              </Link>
            </div>
          )}

          {report && (
            <article className="report-markdown max-w-none">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {report.markdown}
              </ReactMarkdown>
            </article>
          )}
        </section>

        <div className="lg:col-span-5">
          <SavingsCard analytics={analytics} />
        </div>
      </div>

      {confirmReset && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/20 p-6"
          onClick={() => setConfirmReset(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reset-title"
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-lg rounded-dialog border border-hairline bg-surface p-8"
          >
            <div className="flex items-start justify-between gap-8">
              <h2
                id="reset-title"
                className="text-[18px] font-semibold leading-[24px] text-ink"
              >
                Reset protection
              </h2>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                aria-label="Close"
                className="rounded-lg p-1 text-muted transition-colors hover:text-ink"
              >
                <IconX />
              </button>
            </div>

            <p className="mt-8 text-[16px] leading-[24px] text-ink">
              Automatic downgrade is disabled for {agent}.
            </p>

            <div className="mt-8 flex justify-end gap-4">
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="rounded-lg border border-hairline bg-surface px-4 py-2 text-[14px] font-medium leading-[20px] text-muted transition-colors hover:border-muted hover:text-ink"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={onReset}
                disabled={protection === "resetting"}
                className="rounded-lg border border-ink bg-ink px-4 py-2 text-[14px] font-medium leading-[20px] text-surface transition-colors hover:bg-surface hover:text-ink disabled:opacity-40"
              >
                Reset
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
