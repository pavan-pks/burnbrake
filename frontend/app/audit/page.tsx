"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import AgentGraph from "@/components/AgentGraph";
import WasteChart from "@/components/WasteChart";
import { IconArrowRight } from "@/components/icons";
import { runAudit, type AuditResult } from "@/lib/api";

const AGENTS = ["research-bot", "summary-bot"] as const;
type AgentId = (typeof AGENTS)[number];

type AuditState =
  | { kind: "idle" }
  | { kind: "running" }
  | { kind: "ready"; result: AuditResult }
  | { kind: "error"; message: string };

function usd(value: number): string {
  return `$${value.toFixed(4)}`;
}

function AgentSelector({
  value,
  onChange,
  disabled,
}: {
  value: AgentId;
  onChange: (next: AgentId) => void;
  disabled: boolean;
}) {
  return (
    <div role="tablist" aria-label="Agent" className="flex items-center gap-2">
      {AGENTS.map((agent) => {
        const selected = agent === value;
        return (
          <button
            key={agent}
            type="button"
            role="tab"
            aria-selected={selected}
            disabled={disabled}
            onClick={() => onChange(agent)}
            className={`rounded-lg border px-3 py-2 font-mono text-[14px] leading-[20px] transition-colors disabled:opacity-40 ${
              selected
                ? "border-ink bg-ink text-surface"
                : "border-hairline bg-surface text-muted hover:border-muted hover:text-ink"
            }`}
          >
            {agent}
          </button>
        );
      })}
    </div>
  );
}

function FlagList({ result }: { result: AuditResult }) {
  const loopFlags = result.redundancy_output.flags;
  const routerFlags = result.router_output.flags;

  return (
    <div className="space-y-8">
      {loopFlags.length > 0 && (
        <div>
          <h3 className="text-[18px] font-semibold leading-[24px] text-ink">
            Loop Waste
          </h3>
          <ul>
            {loopFlags.map((flag) => (
              <li
                key={`${flag.call_id_1}-${flag.call_id_2}`}
                className="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-2 py-4"
              >
                <div className="min-w-0">
                  <p className="numeric font-mono text-[14px] leading-[20px] text-ink">
                    Call {flag.call_id_1} · Call {flag.call_id_2}
                  </p>
                  <p className="mt-1 text-[14px] leading-[20px] text-muted">
                    {flag.root_cause || "Repeated prompt"}
                  </p>
                </div>
                <div className="flex items-baseline gap-8">
                  <p className="numeric font-mono text-[14px] leading-[20px] text-muted">
                    {(flag.similarity_score * 100).toFixed(1)}%
                  </p>
                  <p className="numeric w-24 text-right font-mono text-[14px] leading-[20px] text-signal">
                    {usd(flag.wasted_usd)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {routerFlags.length > 0 && (
        <div>
          <h3 className="text-[18px] font-semibold leading-[24px] text-ink">
            Model Overspend
          </h3>
          <ul>
            {routerFlags.map((flag) => (
              <li
                key={flag.call_id}
                className="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-2 py-4"
              >
                <div className="min-w-0 flex-1">
                  <p className="numeric font-mono text-[14px] leading-[20px] text-ink">
                    Call {flag.call_id} · {flag.model_used} ·{" "}
                    {flag.complexity_score}/10
                  </p>
                  <p className="mt-1 truncate text-[14px] leading-[20px] text-muted">
                    {flag.prompt_preview}
                  </p>
                </div>
                <p className="numeric w-24 text-right font-mono text-[14px] leading-[20px] text-signal">
                  {usd(flag.overspend_usd)}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default function AuditPage() {
  const [agent, setAgent] = useState<AgentId>("research-bot");
  const [state, setState] = useState<AuditState>({ kind: "idle" });
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const running = state.kind === "running";
  const result = state.kind === "ready" ? state.result : null;

  const loopWaste = result?.redundancy_output.total_waste_usd ?? 0;
  const overspend = result?.router_output.total_overspend_usd ?? 0;
  const wasteDetected = loopWaste > 0 || overspend > 0;
  const flagCount =
    (result?.redundancy_output.flags.length ?? 0) +
    (result?.router_output.flags.length ?? 0);

  const onRun = useCallback(async () => {
    setState({ kind: "running" });
    try {
      const audit = await runAudit(agent, 24);
      if (mounted.current) setState({ kind: "ready", result: audit });
    } catch (error) {
      if (mounted.current) {
        setState({
          kind: "error",
          message: error instanceof Error ? error.message : "Audit failed",
        });
      }
    }
  }, [agent]);

  return (
    <div className="space-y-12">
      <div className="flex flex-wrap items-center justify-between gap-8">
        <div className="flex flex-wrap items-center gap-8">
          <h1 className="text-[18px] font-semibold leading-[24px] text-ink">
            Audit
          </h1>
          <AgentSelector value={agent} onChange={setAgent} disabled={running} />
        </div>

        <button
          type="button"
          onClick={onRun}
          disabled={running}
          className="inline-flex items-center gap-2 rounded-lg bg-signal px-6 py-3 text-[14px] font-medium leading-[20px] text-surface transition-colors hover:bg-signal/90 disabled:bg-hairline disabled:text-muted"
        >
          {running ? "Running" : "Run Audit"}
          <IconArrowRight />
        </button>
      </div>

      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-2">
        <AgentGraph agentId={agent} wasteDetected={wasteDetected} />
        <WasteChart loopWasteUsd={loopWaste} overspendUsd={overspend} />
      </div>

      <section aria-labelledby="flagged-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-8">
          <h2
            id="flagged-heading"
            className="text-[18px] font-semibold leading-[24px] text-ink"
          >
            Flagged Calls
          </h2>
          <div className="flex items-baseline gap-8">
            {result && (
              <p className="numeric font-mono text-[14px] leading-[20px] text-signal">
                {usd(loopWaste + overspend)}
              </p>
            )}
            <Link
              href="/report"
              className="inline-flex items-center gap-2 text-[14px] leading-[20px] text-muted transition-colors hover:text-ink"
            >
              Report
              <IconArrowRight />
            </Link>
          </div>
        </div>

        {state.kind === "error" && (
          <p className="mt-4 text-[14px] leading-[20px] text-signal">
            {state.message}
          </p>
        )}

        {state.kind === "running" && (
          <p className="mt-4 text-[14px] leading-[20px] text-muted">
            Auditing {agent}.
          </p>
        )}

        {state.kind === "idle" && (
          <p className="mt-4 text-[14px] leading-[20px] text-muted">
            No audit run for {agent}.
          </p>
        )}

        {result && flagCount === 0 && (
          <p className="mt-4 text-[14px] leading-[20px] text-muted">
            No flagged calls in the last 24 hours.
          </p>
        )}

        {result && flagCount > 0 && (
          <div className="mt-4">
            <FlagList result={result} />
          </div>
        )}
      </section>
    </div>
  );
}
