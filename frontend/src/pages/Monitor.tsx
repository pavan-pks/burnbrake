

import { useCallback, useEffect, useRef, useState } from "react";
import AgentBudgetChart from "@/components/AgentBudgetChart";
import BurnPreventedChart from "@/components/BurnPreventedChart";
import CallLogTable from "@/components/CallLogTable";
import CustomPromptBox from "@/components/CustomPromptBox";
import SpendTicker from "@/components/SpendTicker";
import { IconBolt } from "@/components/icons";
import {
  getDashboard,
  resetDemo,
  summarizeReplay,
  triggerDemo,
  type Analytics,
  type CallRecord,
  type ReplayBreakdown,
} from "@/lib/api";

const POLL_MS = 3_000;
const FEED_LIMIT = 200;

/**
 * Replay pacing.
 *
 * The demo endpoint replays a fixed script through the proxy; the backend does
 * not accept a speed parameter, so these presets only control how long the UI
 * waits for the background task's rows to land before summarising the run:
 * 1x is a human-paced demo, 120x compresses it, Instant summarises immediately
 * after the first poll. Where the backend *can* go faster, the label is honest
 * about being a client-side wait rather than a server-side speed-up.
 */
type ReplaySpeed = "1x" | "120x" | "Instant";

const SPEEDS: { key: ReplaySpeed; label: string; settleMs: number }[] = [
  { key: "1x", label: "1x", settleMs: 6_000 },
  { key: "120x", label: "120x", settleMs: 1_500 },
  { key: "Instant", label: "Instant", settleMs: 300 },
];

export default function MonitorPage() {
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [calls, setCalls] = useState<CallRecord[]>([]);
  const [simulating, setSimulating] = useState(false);
  const [speed, setSpeed] = useState<ReplaySpeed>("120x");
  const [run, setRun] = useState<ReplayBreakdown | null>(null);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      // One request feeds the KPI strip, both charts and the table, so the
      // numbers on screen can never disagree with each other. `getDashboard`
      // prefers the combined /api/dashboard route and falls back to the split
      // endpoints, so this path works against either backend.
      const payload = await getDashboard(FEED_LIMIT);
      setCalls(payload.calls.slice(0, 30));
      setAnalytics(payload.analytics);
    } catch {
      /* Polling recovers on the next tick. */
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    void load();
    const interval = setInterval(() => {
      void load();
    }, POLL_MS);
    return () => clearInterval(interval);
  }, [load]);

  const onSimulate = async () => {
    if (simulating) return;
    setSimulating(true);
    setRun(null);
    try {
      // Clear first so the breakdown describes this run, not the previous one.
      await resetDemo();
      await triggerDemo();
      // The trigger returns immediately and works in a background task, so
      // wait for the preset's settle window before reading the rows back.
      const settle = SPEEDS.find((s) => s.key === speed)?.settleMs ?? 1_500;
      await new Promise((resolve) => setTimeout(resolve, settle));
      const payload = await getDashboard(FEED_LIMIT);
      setCalls(payload.calls.slice(0, 30));
      setAnalytics(payload.analytics);
      setRun(summarizeReplay(payload.calls));
    } catch {
      /* Polling recovers on the next tick. */
    } finally {
      setSimulating(false);
    }
  };

  return (
    <div className="space-y-12">
      <div className="flex flex-col gap-8 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 sm:flex-1">
          <SpendTicker analytics={analytics} />
        </div>

        <div className="flex shrink-0 flex-col items-stretch gap-4 sm:flex-row sm:items-center">
          {/* Speed presets are secondary: muted until hover/focus, per the
              design system's rule for non-primary actions. */}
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
                  className={`rounded-lg px-2 py-2 font-mono text-[14px] leading-[20px] transition-colors disabled:opacity-40 ${
                    selected ? "text-ink" : "text-muted hover:text-ink"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onSimulate}
            disabled={simulating}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-signal px-6 py-3 text-[14px] font-medium leading-[20px] text-surface transition-colors hover:bg-signal/90 disabled:bg-hairline disabled:text-muted"
          >
            <IconBolt />
            {simulating ? "Replaying" : "Simulate Traffic"}
          </button>
        </div>
      </div>

      {/*
        Run breakdown. Only shown after a replay has been summarised, and only
        with counts read back from the call log — never a predicted outcome.
      */}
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

      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[3fr_2fr]">
        <CallLogTable calls={calls} />
        <CustomPromptBox />
      </div>
    </div>
  );
}
