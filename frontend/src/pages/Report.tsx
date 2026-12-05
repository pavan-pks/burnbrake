

import { useCallback, useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import SavingsCard from "@/components/SavingsCard";
import { IconAlert, IconCheck, IconRefresh, IconX } from "@/components/icons";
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
      <header className="space-y-1 border-b border-hairline pb-6">
        <h1 className="min-w-0 break-words text-[24px] font-semibold leading-[32px] tracking-[-0.02em] text-ink">
          Cost autopsy report
        </h1>
        <p className="text-[14px] leading-[20px] text-muted">
          Review flagged semantic loops, apply one-click tier fixes, and export savings telemetry.
        </p>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-8">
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
                className={`rounded-lg border px-3 py-2 font-mono text-[14px] leading-[20px] transition-colors ${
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
          <div className="flex flex-wrap items-center gap-8">
            <div>
              <p className="text-[14px] leading-[20px] text-muted">
                Recoverable waste
              </p>
              <p className="numeric mt-2 font-mono text-[18px] font-semibold leading-[24px] text-ink">
                {usd(total)}
              </p>
            </div>

            {protection === "applied" ? (
              <div className="reveal-trigger flex items-center gap-2">
                <span className="inline-flex items-center gap-2 rounded-lg border border-hairline bg-surface px-4 py-3 text-[14px] font-medium leading-[20px] text-ink">
                  <IconCheck />
                  Protection active
                </span>
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="reveal inline-flex items-center gap-2 rounded-lg px-2 py-3 text-[14px] leading-[20px] text-muted transition-colors hover:text-ink"
                >
                  <IconRefresh />
                  Reset
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onApply}
                className="inline-flex items-center gap-2 rounded-lg bg-signal px-6 py-3 text-[14px] font-medium leading-[20px] text-surface transition-colors hover:bg-signal/90 disabled:bg-hairline disabled:text-muted"
              >
                Apply fixes
              </button>
            )}
          </div>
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
        <p className="text-[14px] leading-[20px] text-muted">
          No report for {agent}. Run an audit first.
        </p>
      )}

      {report && (
        <article className="report-markdown max-w-[720px]">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>
            {report.markdown}
          </ReactMarkdown>
        </article>
      )}

      <SavingsCard analytics={analytics} />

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
