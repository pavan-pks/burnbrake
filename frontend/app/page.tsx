"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import CallLogTable from "@/components/CallLogTable";
import CustomPromptBox from "@/components/CustomPromptBox";
import SpendTicker from "@/components/SpendTicker";
import { IconBolt } from "@/components/icons";
import {
  getCalls,
  getMetrics,
  triggerDemo,
  type AgentSpend,
  type CallRecord,
  type MetricsResponse,
} from "@/lib/api";

const POLL_MS = 3_000;

const tooltipStyle = {
  borderRadius: 8,
  border: "1px solid #E5E5E5",
  background: "#FFFFFF",
  boxShadow: "none",
  padding: "8px 12px",
  fontSize: 14,
  color: "#181818",
} as const;

function AgentSpendChart({ data }: { data: AgentSpend[] }) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  return (
    <section
      aria-labelledby="spend-chart-heading"
      className="rounded-card border border-hairline bg-surface p-6"
    >
      <h2
        id="spend-chart-heading"
        className="text-[18px] font-semibold leading-[24px] text-ink"
      >
        Spend by Agent
      </h2>

      <div className="mt-6 h-64">
        {!mounted ? (
          <div className="h-full" />
        ) : data.length === 0 ? (
          <div className="flex h-full items-center">
            <p className="text-[14px] leading-[20px] text-muted">
              No spend recorded.
            </p>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
              barCategoryGap="24%"
            >
              <CartesianGrid vertical={false} stroke="#E5E5E5" />
              <XAxis
                dataKey="agent_id"
                axisLine={false}
                tickLine={false}
                tickMargin={12}
                interval={0}
                tick={{
                  fill: "#6A6A6A",
                  fontSize: 14,
                  fontFamily: "var(--font-geist-mono)",
                }}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                tickMargin={12}
                width={64}
                tick={{
                  fill: "#6A6A6A",
                  fontSize: 14,
                  fontFamily: "var(--font-geist-mono)",
                }}
                tickFormatter={(value: number) => `$${value.toFixed(2)}`}
              />
              <Tooltip
                cursor={{ fill: "#FAFAFA" }}
                contentStyle={tooltipStyle}
                labelStyle={{ color: "#181818", fontWeight: 600 }}
                itemStyle={{ color: "#6A6A6A" }}
                formatter={(value) => [`$${Number(value).toFixed(4)}`, "Spend"]}
              />
              <Bar
                dataKey="spend_usd"
                radius={[8, 8, 0, 0]}
                maxBarSize={72}
                isAnimationActive={false}
              >
                {data.map((entry) => (
                  <Cell key={entry.agent_id} fill="#181818" />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}

export default function MonitorPage() {
  const [metrics, setMetrics] = useState<MetricsResponse | null>(null);
  const [calls, setCalls] = useState<CallRecord[]>([]);
  const [simulating, setSimulating] = useState(false);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const [metricsResult, callsResult] = await Promise.allSettled([
        getMetrics(),
        getCalls(30),
      ]);
      if (metricsResult.status === "fulfilled") setMetrics(metricsResult.value);
      if (callsResult.status === "fulfilled") setCalls(callsResult.value);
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
      <div className="flex flex-wrap items-end justify-between gap-8">
        <SpendTicker metrics={metrics} />

        <button
          type="button"
          onClick={onSimulate}
          disabled={simulating}
          className="inline-flex items-center gap-2 rounded-lg bg-signal px-6 py-3 text-[14px] font-medium leading-[20px] text-surface transition-colors hover:bg-signal/90 disabled:bg-hairline disabled:text-muted"
        >
          <IconBolt />
          {simulating ? "Starting" : "Simulate Traffic"}
        </button>
      </div>

      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[3fr_2fr]">
        <AgentSpendChart data={metrics?.by_agent ?? []} />
        <CustomPromptBox />
      </div>

      <CallLogTable calls={calls} />
    </div>
  );
}
