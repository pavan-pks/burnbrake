import { useState } from "react";
import { Link } from "react-router-dom";
import AgentBudgetChart from "@/components/AgentBudgetChart";
import AgentControlStrip from "@/components/AgentControlStrip";
import BurnPreventedChart from "@/components/BurnPreventedChart";
import CallLogTable from "@/components/CallLogTable";
import ConnectAgentPanel from "@/components/ConnectAgentPanel";
import CustomPromptBox from "@/components/CustomPromptBox";
import LiveFirewallLog from "@/components/LiveFirewallLog";
import SpendTicker from "@/components/SpendTicker";
import { IconBolt } from "@/components/icons";
import {
  resetDemo,
  startDemoStream,
  stopDemoStream,
  summarizeReplay,
  triggerDemo,
  type ReplayBreakdown,
} from "@/lib/api";
import {
  refreshDashboard,
  toggleWorkbenchMode,
  useLiveTelemetry,
} from "@/lib/liveStore";

type ReplaySpeed = "1x" | "10x" | "Instant";

const SPEEDS: { key: ReplaySpeed; label: string }[] = [
  { key: "1x", label: "1x" },
  { key: "10x", label: "10x" },
  { key: "Instant", label: "Instant" },
];

export default function MonitorPage() {
  const {
    analytics,
    calls,
    agents,
    workbenchEnabled,
    workbenchBusy,
    continuousRunning,
    streamConnected,
    liveLogs,
  } = useLiveTelemetry();
  const [simulating, setSimulating] = useState(false);
  const [streamBusy, setStreamBusy] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [showConnect, setShowConnect] = useState(false);
  const [speed, setSpeed] = useState<ReplaySpeed>("1x");
  const [run, setRun] = useState<ReplayBreakdown | null>(null);

  const isEmptyState =
    calls.length === 0 && agents.length === 0 && !continuousRunning;

  const onToggleContinuous = async () => {
    if (streamBusy) return;
    setStreamBusy(true);
    try {
      if (continuousRunning) {
        await stopDemoStream();
      } else {
        await startDemoStream(speed);
      }
      await refreshDashboard();
    } catch {
      /* SSE updates state cleanly. */
    } finally {
      setStreamBusy(false);
    }
  };

  const onSimulateBatch = async () => {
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
    <div className="animate-bb-fade-up space-y-10">
      <div
        className={`flex flex-wrap items-center justify-between gap-4 rounded-card border px-5 py-3.5 transition-colors ${
          workbenchEnabled
            ? "border-emerald-500/30 bg-emerald-500/5"
            : "border-rose-500/30 bg-rose-500/5"
        }`}
      >
        <div className="space-y-0.5">
          <p className="text-[14px] font-medium text-ink">
            {workbenchEnabled
              ? "Active AI Spend Firewall: Enforcing budgets, RPM limits, auto-downgrade, and 5-in-5m loop circuit breakers."
              : "Unprotected Mode: Every agent call bills at full frontier rates with zero loop or budget protection."}
          </p>
          <p className="text-[12px] text-muted">
            New to BurnBrake? Follow the{" "}
            <Link to="/tutorial" className="underline hover:text-ink">
              5-step interactive tutorial
            </Link>{" "}
            or read{" "}
            <Link to="/docs" className="underline hover:text-ink">
              Docs
            </Link>
            .
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowConnect((v) => !v)}
            className="rounded-lg border border-hairline bg-surface px-3.5 py-2 font-mono text-[12px] font-medium text-ink transition-colors hover:border-muted"
          >
            {showConnect ? "Hide Connect Agent" : "+ Connect Agent"}
          </button>

          <button
            type="button"
            disabled={workbenchBusy}
            onClick={() => void toggleWorkbenchMode()}
            className={`shrink-0 rounded-lg px-4 py-2 font-mono text-[12px] font-semibold transition-colors disabled:opacity-50 ${
              workbenchEnabled
                ? "border border-emerald-500/40 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
                : "bg-signal text-surface hover:bg-signal/90"
            }`}
          >
            {workbenchEnabled ? "Disable Guardrails" : "Enable Guardrails"}
          </button>
        </div>
      </div>

      {(isEmptyState || showConnect) && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
          <div className={isEmptyState ? "lg:col-span-3" : "lg:col-span-5"}>
            <ConnectAgentPanel />
          </div>
          {isEmptyState && (
            <section className="animate-bb-fade-up flex flex-col justify-between rounded-card border border-hairline bg-surface p-6 lg:col-span-2">
              <div className="space-y-2">
                <p className="font-mono text-[11px] uppercase tracking-wider text-signal">
                  Hackathon Demo Sandbox
                </p>
                <h2 className="text-[18px] font-semibold text-ink">
                  No Live Agents Connected Yet?
                </h2>
                <p className="text-[13px] leading-[20px] text-muted">
                  Launch a continuous stream of 5 simulated enterprise agents
                  (including a compounding-loop <code className="font-mono text-ink">research-bot</code>)
                  and flip <strong>Guardrails ON/OFF</strong> mid-stream.
                </p>
              </div>
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={streamBusy}
                  onClick={() => void onToggleContinuous()}
                  className="inline-flex items-center gap-2 rounded-lg bg-signal px-5 py-2.5 text-[14px] font-medium text-surface transition-colors hover:bg-signal/90 disabled:opacity-50"
                >
                  <IconBolt />
                  Start Continuous Demo
                </button>
                <button
                  type="button"
                  disabled={simulating}
                  onClick={() => void onSimulateBatch()}
                  className="rounded-lg border border-hairline px-4 py-2.5 text-[13px] font-medium text-ink transition-colors hover:border-muted disabled:opacity-50"
                >
                  Run 1 Batch
                </button>
              </div>
            </section>
          )}
        </div>
      )}

      <div className="flex flex-col gap-8 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 sm:flex-1">
          <SpendTicker analytics={analytics} />
        </div>

        <div className="flex shrink-0 flex-col items-stretch gap-2.5 sm:flex-row sm:items-center">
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
                  disabled={simulating || continuousRunning}
                  className={`rounded-lg px-2.5 py-2 font-mono text-[13px] leading-[20px] transition-colors disabled:opacity-40 ${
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
            className="inline-flex shrink-0 items-center justify-center rounded-lg border border-hairline px-3.5 py-2.5 text-[13px] font-medium leading-[20px] text-muted transition-colors hover:border-muted hover:text-ink disabled:opacity-40"
          >
            {resetting ? "Resetting..." : "Reset Demo"}
          </button>

          <button
            type="button"
            onClick={() => void onSimulateBatch()}
            disabled={simulating || continuousRunning}
            className="inline-flex shrink-0 items-center justify-center rounded-lg border border-hairline px-3.5 py-2.5 text-[13px] font-medium leading-[20px] text-ink transition-colors hover:border-muted disabled:opacity-40"
          >
            {simulating ? "Running Batch..." : "1 Batch"}
          </button>

          <button
            type="button"
            onClick={() => void onToggleContinuous()}
            disabled={streamBusy}
            className={`inline-flex shrink-0 items-center justify-center gap-2 rounded-lg px-5 py-2.5 text-[14px] font-medium leading-[20px] transition-colors disabled:opacity-50 ${
              continuousRunning
                ? "border border-rose-500/50 bg-rose-500/15 text-rose-600 hover:bg-rose-500/25 dark:text-rose-400"
                : "bg-signal text-surface hover:bg-signal/90"
            }`}
          >
            <IconBolt />
            {continuousRunning ? "Stop Continuous Stream" : "Continuous Demo"}
          </button>
        </div>
      </div>

      {run && run.total > 0 && (
        <section aria-labelledby="run-breakdown-heading" className="animate-bb-fade-up">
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

      <AgentControlStrip agents={agents} workbenchEnabled={workbenchEnabled} />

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
