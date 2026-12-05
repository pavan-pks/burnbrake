import { useState } from "react";
import { Link } from "react-router-dom";
import AgentBudgetChart from "@/components/AgentBudgetChart";
import AgentControlStrip from "@/components/AgentControlStrip";
import BurnPreventedChart from "@/components/BurnPreventedChart";
import CallLogTable from "@/components/CallLogTable";
import ConnectAgentPanel from "@/components/ConnectAgentPanel";
import LiveFirewallLog from "@/components/LiveFirewallLog";
import SavingsCard from "@/components/SavingsCard";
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
  const [actionError, setActionError] = useState<string | null>(null);

  const isEmptyState =
    calls.length === 0 && agents.length === 0 && !continuousRunning;

  const onToggleContinuous = async () => {
    if (streamBusy) return;
    setStreamBusy(true);
    setActionError(null);
    try {
      if (continuousRunning) {
        await stopDemoStream();
      } else {
        await startDemoStream(speed);
      }
      await refreshDashboard();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to toggle stream");
    } finally {
      setStreamBusy(false);
    }
  };

  const onSimulateBatch = async () => {
    if (simulating) return;
    setSimulating(true);
    setActionError(null);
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
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Simulation batch failed");
    } finally {
      setSimulating(false);
    }
  };

  const onReset = async () => {
    if (resetting || simulating) return;
    setResetting(true);
    setActionError(null);
    try {
      await resetDemo();
      setRun(null);
      await refreshDashboard();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Reset failed");
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="animate-bb-fade-up space-y-12">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-hairline bg-surface px-6 py-4">
        <div className="space-y-1">
          <p className="text-[14px] font-medium leading-[20px] text-ink">
            {workbenchEnabled
              ? "Firewall active: budgets, RPM limits, auto-downgrade, and loop circuit breakers enforced"
              : "Unprotected mode: every call bills at frontier rates with zero loop or budget protection"}
          </p>
          <p className="text-[12px] leading-[16px] text-muted">
            Walk through the{" "}
            <Link to="/tutorial" className="underline hover:text-ink">
              5-step tutorial
            </Link>{" "}
            or read{" "}
            <Link to="/docs" className="underline hover:text-ink">
              Docs
            </Link>{" "}
            to integrate with OpenAI or LangChain
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setShowConnect((v) => !v)}
            className="rounded-lg border border-hairline bg-paper px-3 py-2 text-[14px] font-medium leading-[20px] text-ink transition-colors hover:border-muted"
          >
            {showConnect ? "Hide connect agent" : "Connect agent"}
          </button>

          <button
            type="button"
            disabled={workbenchBusy}
            onClick={() => void toggleWorkbenchMode()}
            className={`shrink-0 rounded-lg border px-4 py-2 font-mono text-[12px] font-medium leading-[16px] transition-colors disabled:opacity-50 ${
              workbenchEnabled
                ? "border-hairline bg-paper text-ink hover:border-muted"
                : "border-signal/60 bg-paper text-signal hover:border-signal"
            }`}
          >
            {workbenchEnabled ? "Disable guardrails" : "Enable guardrails"}
          </button>
        </div>
      </div>

      {actionError && (
        <p role="alert" className="rounded-lg border border-signal/40 bg-surface px-4 py-3 text-[13px] font-medium text-signal">
          {actionError}
        </p>
      )}

      {(isEmptyState || showConnect) && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
          <div className={isEmptyState ? "lg:col-span-3" : "lg:col-span-5"}>
            <ConnectAgentPanel />
          </div>
          {isEmptyState && (
            <section className="animate-bb-fade-up flex flex-col justify-between rounded-card border border-hairline bg-surface p-6 lg:col-span-2">
              <div className="space-y-2">
                <h2 className="text-[18px] font-semibold leading-[24px] text-ink">
                  Demo sandbox
                </h2>
                <p className="text-[14px] leading-[20px] text-muted">
                  Launch a continuous stream of five simulated enterprise agents
                  and toggle guardrails mid-run to compare counterfactual spend.
                </p>
              </div>
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={streamBusy}
                  onClick={() => void onToggleContinuous()}
                  className="inline-flex items-center gap-2 rounded-lg bg-signal px-5 py-2.5 text-[14px] font-medium leading-[20px] text-surface transition-colors hover:bg-signal/90 disabled:opacity-50"
                >
                  <IconBolt />
                  Start continuous demo
                </button>
                <button
                  type="button"
                  disabled={simulating}
                  onClick={() => void onSimulateBatch()}
                  className="rounded-lg border border-hairline px-4 py-2.5 text-[14px] font-medium leading-[20px] text-ink transition-colors hover:border-muted disabled:opacity-50"
                >
                  Run 1 batch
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
                  disabled={simulating || continuousRunning}
                  className={`rounded-lg px-3 py-2 font-mono text-[14px] leading-[20px] transition-colors disabled:opacity-40 ${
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
            className="inline-flex shrink-0 items-center justify-center rounded-lg border border-hairline px-4 py-2.5 text-[14px] font-medium leading-[20px] text-muted transition-colors hover:border-muted hover:text-ink disabled:opacity-40"
          >
            {resetting ? "Resetting" : "Reset demo"}
          </button>

          <button
            type="button"
            onClick={() => void onSimulateBatch()}
            disabled={simulating || continuousRunning}
            className="inline-flex shrink-0 items-center justify-center rounded-lg border border-hairline px-4 py-2.5 text-[14px] font-medium leading-[20px] text-ink transition-colors hover:border-muted disabled:opacity-40"
          >
            {simulating ? "Running" : "1 batch"}
          </button>

          <button
            type="button"
            onClick={() => void onToggleContinuous()}
            disabled={streamBusy}
            className={`inline-flex shrink-0 items-center justify-center gap-2 rounded-lg px-5 py-2.5 text-[14px] font-medium leading-[20px] transition-colors disabled:opacity-50 ${
              continuousRunning
                ? "border border-signal text-signal hover:bg-signal/10"
                : "bg-signal text-surface hover:bg-signal/90"
            }`}
          >
            <IconBolt />
            {continuousRunning ? "Stop stream" : "Continuous demo"}
          </button>
        </div>
      </div>

      {actionError && (
        <p role="alert" className="rounded-lg border border-signal/40 bg-surface px-4 py-3 text-[13px] font-medium text-signal">
          {actionError}
        </p>
      )}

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

      <SavingsCard analytics={analytics} />

      <CallLogTable calls={calls} />
    </div>
  );
}
