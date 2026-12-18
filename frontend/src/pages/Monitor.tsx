import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import AgentBudgetChart from "@/components/AgentBudgetChart";
import BurnPreventedChart from "@/components/BurnPreventedChart";
import CallLogTable from "@/components/CallLogTable";
import LiveFirewallLog from "@/components/LiveFirewallLog";
import SpendTicker from "@/components/SpendTicker";
import { IconBolt } from "@/components/icons";
import {
  getProjections,
  resetDemo,
  startDemoStream,
  stopDemoStream,
  summarizeReplay,
  triggerDemo,
  type ReplayBreakdown,
  type SpendProjection,
} from "@/lib/api";
import { refreshDashboard, useLiveTelemetry } from "@/lib/liveStore";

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
    continuousRunning,
    streamConnected,
    liveLogs,
  } = useLiveTelemetry();
  const [simulating, setSimulating] = useState(false);
  const [streamBusy, setStreamBusy] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [speed, setSpeed] = useState<ReplaySpeed>("1x");
  const [run, setRun] = useState<ReplayBreakdown | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [fleetProjection, setFleetProjection] = useState<SpendProjection | null>(null);

  useEffect(() => {
    let active = true;
    getProjections()
      .then((res) => {
        if (active && res) setFleetProjection(res.fleet);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [calls.length]);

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
    <div className="animate-bb-fade-up space-y-10">
      {/* Clean Header + Demo Controls */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-hairline pb-6">
        <div className="min-w-0 space-y-1">
          <h1 className="min-w-0 break-words text-[24px] font-semibold leading-[32px] tracking-[-0.02em] text-ink">
            Live monitor
          </h1>
          <p className="text-[14px] leading-[20px] text-muted">
            {workbenchEnabled
              ? "Guardrails enforced: loops, budgets, and auto-downgrade active"
              : "Guardrails bypassed: raw frontier billing"}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <div
            role="radiogroup"
            aria-label="Replay speed"
            className="flex items-center rounded-lg border border-hairline bg-surface p-1"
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
                  className={`min-h-[28px] rounded-md px-2.5 py-1 font-mono text-[12px] transition-colors disabled:opacity-40 ${
                    selected
                      ? "bg-ink font-medium text-surface"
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
            className="min-h-[36px] rounded-lg border border-hairline bg-surface px-3.5 py-2 text-[13px] font-medium text-muted transition-colors hover:border-muted hover:text-ink disabled:opacity-40"
          >
            {resetting ? "Resetting" : "Reset"}
          </button>

          <button
            type="button"
            onClick={() => void onSimulateBatch()}
            disabled={simulating || continuousRunning}
            className="min-h-[36px] rounded-lg border border-hairline bg-surface px-3.5 py-2 text-[13px] font-medium text-ink transition-colors hover:border-muted disabled:opacity-40"
          >
            {simulating ? "Running" : "1 batch"}
          </button>

          <button
            type="button"
            onClick={() => void onToggleContinuous()}
            disabled={streamBusy}
            className={`inline-flex min-h-[36px] items-center justify-center gap-2 rounded-lg px-4 py-2 text-[13px] font-medium transition-colors disabled:opacity-50 ${
              continuousRunning
                ? "border border-signal text-signal hover:bg-signal/10"
                : "bg-signal text-surface hover:bg-signal/90"
            }`}
          >
            <IconBolt />
            {continuousRunning ? "Stop stream" : "Continuous demo"}
          </button>
        </div>
      </header>

      <section
        aria-label="Spend summary"
        className="rounded-card border border-hairline bg-surface p-6"
      >
        <SpendTicker analytics={analytics} projection={fleetProjection} />
      </section>

      {actionError && (
        <p
          role="alert"
          className="rounded-lg border border-signal/40 bg-surface px-4 py-3 text-[13px] font-medium text-signal"
        >
          {actionError}
        </p>
      )}

      {/* Clean 2-Path Empty State when no traffic has arrived yet */}
      {isEmptyState && (
        <section
          aria-label="Getting started"
          className="grid grid-cols-1 gap-4 md:grid-cols-2"
        >
          <div className="flex flex-col justify-between rounded-card border border-hairline bg-surface p-6">
            <div className="space-y-2">
              <h2 className="text-[16px] font-semibold text-ink">
                Connect your company&apos;s agents
              </h2>
              <p className="text-[14px] leading-[20px] text-muted">
                Register an agent, pick its primary model and dollar cap, and route
                OpenAI or LangChain traffic through BurnBrake.
              </p>
            </div>
            <div className="mt-6 flex items-center gap-3">
              <Link
                to="/agents"
                className="min-h-[36px] rounded-lg bg-ink px-4 py-2 text-[13px] font-medium text-surface transition-opacity hover:opacity-90"
              >
                Add an agent
              </Link>
              <Link
                to="/docs"
                className="min-h-[36px] rounded-lg border border-hairline px-4 py-2 text-[13px] font-medium text-ink transition-colors hover:border-muted"
              >
                SDK docs
              </Link>
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-card border border-hairline bg-surface p-6">
            <div className="space-y-2">
              <h2 className="text-[16px] font-semibold text-ink">
                Or run the sandbox simulation
              </h2>
              <p className="text-[14px] leading-[20px] text-muted">
                Stream five enterprise bots with realistic context sizes and flip
                Guardrails On in the header to watch savings diverge live.
              </p>
            </div>
            <div className="mt-6 flex items-center gap-3">
              <button
                type="button"
                disabled={streamBusy}
                onClick={() => void onToggleContinuous()}
                className="inline-flex min-h-[36px] items-center gap-2 rounded-lg bg-signal px-4 py-2 text-[13px] font-medium text-surface transition-colors hover:bg-signal/90 disabled:opacity-50"
              >
                <IconBolt />
                Start continuous demo
              </button>
              <Link
                to="/tutorial"
                className="min-h-[36px] rounded-lg border border-hairline px-4 py-2 text-[13px] font-medium text-ink transition-colors hover:border-muted"
              >
                5-step guide
              </Link>
            </div>
          </div>
        </section>
      )}

      {run && run.total > 0 && (
        <section aria-labelledby="run-breakdown-heading">
          <h2 id="run-breakdown-heading" className="sr-only">
            Last batch breakdown
          </h2>
          <dl className="grid grid-cols-2 gap-4 rounded-card border border-hairline bg-surface p-4 sm:grid-cols-4">
            {(
              [
                { label: "Allowed", value: run.allowed, accent: false },
                { label: "Downgraded", value: run.downgraded, accent: false },
                { label: "Blocked", value: run.blocked, accent: true },
                { label: "Failed", value: run.failed, accent: false },
              ] as const
            ).map((item) => (
              <div key={item.label} className="min-w-0">
                <dt className="text-[12px] text-muted">{item.label}</dt>
                <dd
                  className={`numeric mt-1 font-mono text-[16px] font-semibold ${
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

      {/* Primary Charts */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <div className="rounded-card border border-hairline bg-surface p-6">
          <BurnPreventedChart series={analytics?.series ?? []} />
        </div>
        <div className="rounded-card border border-hairline bg-surface p-6">
          <AgentBudgetChart
            rows={analytics?.by_agent ?? []}
            tiers={analytics?.tiers ?? []}
          />
        </div>
      </div>

      <LiveFirewallLog
        logs={liveLogs}
        streamConnected={streamConnected}
        workbenchEnabled={workbenchEnabled}
      />

      <CallLogTable calls={calls} />
    </div>
  );
}
