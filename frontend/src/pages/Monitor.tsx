

import { useCallback, useEffect, useRef, useState } from "react";
import AgentBudgetChart from "@/components/AgentBudgetChart";
import BurnPreventedChart from "@/components/BurnPreventedChart";
import CallLogTable from "@/components/CallLogTable";
import CustomPromptBox from "@/components/CustomPromptBox";
import SpendTicker from "@/components/SpendTicker";
import { IconBolt } from "@/components/icons";
import {
  getDashboard,
  triggerDemo,
  type Analytics,
  type CallRecord,
} from "@/lib/api";

const POLL_MS = 3_000;
const FEED_LIMIT = 200;

export default function MonitorPage() {
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [calls, setCalls] = useState<CallRecord[]>([]);
  const [simulating, setSimulating] = useState(false);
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
    try {
      await triggerDemo();
      await load();
    } catch {
      /* Polling picks the run up on the next tick. */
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

        <button
          type="button"
          onClick={onSimulate}
          disabled={simulating}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-signal px-6 py-3 text-[14px] font-medium leading-[20px] text-surface transition-colors hover:bg-signal/90 disabled:bg-hairline disabled:text-muted"
        >
          <IconBolt />
          {simulating ? "Starting" : "Simulate Traffic"}
        </button>
      </div>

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
