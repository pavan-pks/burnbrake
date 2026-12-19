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
  triggerDemo,
  type SpendProjection,
} from "@/lib/api";
import { refreshDashboard, useLiveTelemetry } from "@/lib/liveStore";

type ReplaySpeed = "1x" | "10x" | "Instant";

const SPEEDS: ReplaySpeed[] = ["1x", "10x", "Instant"];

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
      setActionError(err instanceof Error ? err.message : "Failed to toggle simulator");
    } finally {
      setStreamBusy(false);
    }
  };

  const onSimulateBatch = async () => {
    if (simulating) return;
    setSimulating(true);
    setActionError(null);
    try {
      await triggerDemo(speed);
      await refreshDashboard();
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
      await refreshDashboard();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Reset failed");
    } finally {
      setResetting(false);
    }
  };

  const isEmpty = calls.length === 0 && agents.length === 0 && !continuousRunning;

  return (
    <div className="animate-bb-fade-up space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-hairline pb-6">
        <div className="space-y-1">
          <h1 className="text-[24px] font-semibold tracking-tight text-ink">
            Live monitor
          </h1>
          <p className="text-[13px] text-muted">
            {workbenchEnabled
              ? "Enforced: virtual keys, purpose guard (403), loop & cap breakers (429), and auto-downgrade."
              : "Bypassed: upstream calls bill at raw frontier rates without enforcement."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/agents"
            className="inline-flex min-h-[34px] items-center rounded-lg border border-hairline bg-surface px-3.5 py-1.5 text-[13px] font-medium text-ink transition-colors hover:border-ink"
          >
            Manage keys &amp; caps
          </Link>
          <Link
            to="/routing"
            className="inline-flex min-h-[34px] items-center rounded-lg bg-ink px-3.5 py-1.5 text-[13px] font-medium text-surface transition-opacity hover:opacity-90"
          >
            Test proxy
          </Link>
        </div>
      </header>

      <section
        aria-label="Spend summary"
        className="rounded-card border border-hairline bg-surface p-6"
      >
        <SpendTicker analytics={analytics} projection={fleetProjection} />
      </section>

      {isEmpty && (
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-dashed border-hairline bg-surface p-6">
          <div className="space-y-1">
            <p className="text-[14px] font-medium text-ink">
              No proxy traffic recorded yet
            </p>
            <p className="text-[13px] text-muted">
              Issue a <code className="font-mono text-ink">bb_live_...</code> key in Agents &amp; Keys, or run a simulated burst below.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void onSimulateBatch()}
            disabled={simulating}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-signal px-4 py-1.5 text-[13px] font-medium text-surface disabled:opacity-40"
          >
            <IconBolt />
            {simulating ? "Running..." : "Run 1 simulated batch"}
          </button>
        </section>
      )}

      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-card border border-hairline bg-surface p-6">
          <BurnPreventedChart series={analytics?.series ?? []} />
        </div>
        <div className="rounded-card border border-hairline bg-surface p-6">
          <AgentBudgetChart
            rows={analytics?.by_agent ?? []}
            tiers={analytics?.tiers ?? []}
          />
        </div>
      </section>

      <LiveFirewallLog
        logs={liveLogs}
        streamConnected={streamConnected}
        workbenchEnabled={workbenchEnabled}
      />

      <section className="rounded-card border border-hairline bg-surface p-6">
        <CallLogTable calls={calls} />
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-hairline bg-surface px-5 py-3">
        <div className="flex items-center gap-2 text-[12px] text-muted">
          <span className="font-medium text-ink">Offline simulator</span>
          <span>·</span>
          <span>Replays synthetic agent traffic for evaluation without API keys</span>
          {actionError && <span className="text-signal">· {actionError}</span>}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="radiogroup"
            aria-label="Replay speed"
            className="flex items-center rounded-lg border border-hairline bg-paper p-0.5"
          >
            {SPEEDS.map((opt) => (
              <button
                key={opt}
                type="button"
                role="radio"
                aria-checked={speed === opt}
                onClick={() => setSpeed(opt)}
                disabled={simulating || continuousRunning}
                className={`rounded-md px-2 py-1 font-mono text-[11px] transition-colors ${
                  speed === opt ? "bg-ink text-surface" : "text-muted hover:text-ink"
                }`}
              >
                {opt}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void onSimulateBatch()}
            disabled={simulating || continuousRunning}
            className="min-h-[30px] rounded-lg border border-hairline bg-paper px-3 py-1 text-[12px] font-medium text-ink hover:border-ink disabled:opacity-40"
          >
            1 batch
          </button>

          <button
            type="button"
            onClick={() => void onToggleContinuous()}
            disabled={streamBusy}
            className={`min-h-[30px] rounded-lg px-3 py-1 text-[12px] font-medium transition-colors disabled:opacity-40 ${
              continuousRunning
                ? "bg-signal text-surface"
                : "border border-hairline bg-paper text-ink hover:border-ink"
            }`}
          >
            {continuousRunning ? "Stop stream" : "Continuous demo"}
          </button>

          <button
            type="button"
            onClick={() => void onReset()}
            disabled={resetting || simulating}
            className="min-h-[30px] rounded-lg border border-hairline bg-paper px-3 py-1 text-[12px] text-muted hover:text-ink disabled:opacity-40"
          >
            Reset
          </button>
        </div>
      </footer>
    </div>
  );
}
