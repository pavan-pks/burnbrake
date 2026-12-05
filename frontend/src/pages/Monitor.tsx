import { useState } from "react";
import AgentBudgetChart from "@/components/AgentBudgetChart";
import BurnPreventedChart from "@/components/BurnPreventedChart";
import CallLogTable from "@/components/CallLogTable";
import CustomPromptBox from "@/components/CustomPromptBox";
import LiveFirewallLog from "@/components/LiveFirewallLog";
import SpendTicker from "@/components/SpendTicker";
import { IconBolt } from "@/components/icons";
import {
  resetDemo,
  summarizeReplay,
  triggerDemo,
  type ReplayBreakdown,
} from "@/lib/api";
import { refreshDashboard, useLiveTelemetry } from "@/lib/liveStore";

type ReplaySpeed = "1x" | "10x" | "Instant";

const SPEEDS: { key: ReplaySpeed; label: string }[] = [
  { key: "1x", label: "1x" },
  { key: "10x", label: "10x" },
  { key: "Instant", label: "Instant" },
];

export default function MonitorPage() {
  const { analytics, calls, workbenchEnabled, streamConnected, liveLogs } =
    useLiveTelemetry();
  const [simulating, setSimulating] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [speed, setSpeed] = useState<ReplaySpeed>("10x");
  const [run, setRun] = useState<ReplayBreakdown | null>(null);

  const onSimulate = async () => {
    if (simulating) return;
    setSimulating(true);
    setRun(null);
    try {
      const res = await triggerDemo(speed);
      await refreshDashboard();
      if (
        res.allowed !== undefined &&
        res.downgraded !== undefined &&
        res.blocked !== undefined &&
        res.failed !== undefined
      ) {
        const total = res.allowed + res.downgraded + res.blocked + res.failed;
        setRun({
          total,
          allowed: res.allowed,
          downgraded: res.downgraded,
          blocked: res.blocked,
          failed: res.failed,
        });
      } else {
        setRun(summarizeReplay(calls));
      }
    } catch {
      /* SSE / refresh recovers cleanly. */
    } finally {
      setSimulating(false);
    }
  };

  const onReset = async () => {
    if (resetting || simulating) return;
    setResetting(true);
    try {
      await resetDemo();
      setRun(null);
      await refreshDashboard();
    } catch {
      /* Ignore transient errors. */
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-12">
      <div className="flex flex-col gap-8 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 sm:flex-1">
          <SpendTicker analytics={analytics} />
        </div>

        <div className="flex shrink-0 flex-col items-stretch gap-3 sm:flex-row sm:items-center">
          <div
            role="radiogroup"
            aria-label="Replay speed"
            className="reveal-trigger flex items-center gap-1"
          >
            {SPEEDS.map((option) => {
              const selected = speed === option.key;
              return (
                <button
                  key={option.key}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setSpeed(option.key)}
                  disabled={simulating}
                  className={`rounded-lg px-2.5 py-2 font-mono text-[14px] leading-[20px] transition-colors disabled:opacity-40 ${
                    selected
                      ? "bg-hairline/60 font-medium text-ink"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onReset}
            disabled={resetting || simulating}
            className="inline-flex shrink-0 items-center justify-center rounded-lg border border-hairline px-4 py-3 text-[14px] font-medium leading-[20px] text-muted transition-colors hover:border-muted hover:text-ink disabled:opacity-40"
          >
            {resetting ? "Resetting..." : "Reset Demo"}
          </button>

          <button
            type="button"
            onClick={onSimulate}
            disabled={simulating}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-signal px-6 py-3 text-[14px] font-medium leading-[20px] text-surface transition-colors hover:bg-signal/90 disabled:bg-hairline disabled:text-muted"
          >
            <IconBolt />
            {simulating ? "Replaying..." : "Simulate Traffic"}
          </button>
        </div>
      </div>

      {run && run.total > 0 && (
        <section aria-labelledby="run-breakdown-heading">
          <h2 id="run-breakdown-heading" className="sr-only">
            Last replay run
          </h2>
          <dl className="grid grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-4">
            {(
              [
                { label: "Allowed", value: run.allowed, accent: false },
                { label: "Downgraded", value: run.downgraded, accent: false },
                { label: "Blocked", value: run.blocked, accent: true },
                { label: "Failed", value: run.failed, accent: false },
              ] as const
            ).map((item) => (
              <div key={item.label} className="min-w-0">
                <dt className="text-[14px] leading-[20px] text-muted">
                  {item.label}
                </dt>
                <dd
                  className={`numeric mt-1 font-mono text-[16px] font-semibold leading-[24px] sm:text-[18px] ${
                    item.accent && item.value > 0 ? "text-signal" : "text-ink"
                  }`}
                >
                  {item.value}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      <div className="grid grid-cols-1 gap-12 lg:grid-cols-2 lg:gap-8">
        <BurnPreventedChart series={analytics?.series ?? []} />
        <AgentBudgetChart
          rows={analytics?.by_agent ?? []}
          tiers={analytics?.tiers ?? []}
        />
      </div>

      <LiveFirewallLog
        logs={liveLogs}
        streamConnected={streamConnected}
        workbenchEnabled={workbenchEnabled}
      />

      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[3fr_2fr]">
        <CallLogTable calls={calls} />
        <CustomPromptBox />
      </div>
    </div>
  );
}
