"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { tierSplit, type AgentBudgetRow, type ModelTier } from "@/lib/api";
import { useChartTheme } from "@/lib/chartTheme";

type AgentBudgetChartProps = {
  rows: AgentBudgetRow[];
  tiers: ModelTier[];
};

type Row = {
  agent_id: string;
  /** Spend up to the cap (all spend when the agent has no cap). */
  within: number;
  /** Spend beyond the cap, drawn in vermilion past the cap mark. */
  over: number;
  /** Unused cap, drawn as a hairline ghost so the limit is visible. */
  headroom: number;
  spend: number;
  cap: number;
  pct: number | null;
  /** Which stacked segment ends the bar, so only it gets a rounded tip. */
  terminal: "within" | "over" | "headroom";
};

type BarShapeProps = {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  fill?: string;
  payload?: Row;
  dataKey?: string | number;
};

/** Right-rounded stack segment; interior joints stay square so the bar reads
 *  as one continuous quantity split at the cap. */
function StackSegment({
  x = 0,
  y = 0,
  width = 0,
  height = 0,
  fill = "none",
  payload,
  dataKey,
}: BarShapeProps) {
  if (width <= 0 || height <= 0) return <g />;
  const r = Math.min(8, width, height / 2);
  const rounded = payload ? String(dataKey) === payload.terminal : true;
  const d = rounded
    ? `M${x},${y} H${x + width - r} A${r},${r} 0 0 1 ${x + width},${y + r} V${y + height - r} A${r},${r} 0 0 1 ${x + width - r},${y + height} H${x} Z`
    : `M${x},${y} H${x + width} V${y + height} H${x} Z`;
  return <path d={d} fill={fill} />;
}

export default function AgentBudgetChart({ rows, tiers }: AgentBudgetChartProps) {
  const [mounted, setMounted] = useState(false);
  const theme = useChartTheme();

  useEffect(() => {
    setMounted(true);
  }, []);

  const data = useMemo<Row[]>(
    () =>
      [...rows]
        .sort((a, b) => b.spend_usd - a.spend_usd)
        .map((row) => {
          const cap = row.cap_usd;
          const spend = row.spend_usd;
          const capped = cap > 0;
          const within = capped ? Math.min(spend, cap) : spend;
          const over = capped ? Math.max(0, spend - cap) : 0;
          return {
            agent_id: row.agent_id,
            within: Number(within.toFixed(6)),
            over: Number(over.toFixed(6)),
            headroom: capped ? Number(Math.max(0, cap - spend).toFixed(6)) : 0,
            spend: Number(spend.toFixed(6)),
            cap,
            pct: capped ? (spend / cap) * 100 : null,
            terminal: over > 0 ? "over" : capped ? "headroom" : "within",
          };
        }),
    [rows],
  );

  const split = useMemo(() => tierSplit(tiers), [tiers]);
  const capped = data.some((row) => row.cap > 0);
  const overCount = data.filter((row) => row.over > 0).length;
  const totalCap = data.reduce((sum, row) => sum + row.cap, 0);
  const totalSpend = data.reduce((sum, row) => sum + row.spend, 0);
  const chartHeight = Math.max(192, data.length * 48);

  return (
    <section aria-labelledby="budget-chart-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <h2
          id="budget-chart-heading"
          className="text-[18px] font-semibold leading-[24px] text-ink"
        >
          Spend vs Budget Cap
        </h2>
        {data.length > 0 && (
          <p className="numeric font-mono text-[14px] leading-[20px] text-muted">
            {overCount > 0
              ? `${overCount} over cap`
              : totalCap > 0
                ? `${Math.round((totalSpend / totalCap) * 100)}% of cap`
                : `${data.length} agents`}
          </p>
        )}
      </div>

      <div className="mt-6" style={{ height: chartHeight }}>
        {!mounted ? (
          <div className="h-full" />
        ) : data.length === 0 ? (
          <div className="flex h-full items-center">
            <p className="text-[14px] leading-[20px] text-muted">
              No agent spend recorded.
            </p>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              layout="vertical"
              margin={{ top: 0, right: 16, bottom: 0, left: 0 }}
              barCategoryGap="24%"
            >
              <CartesianGrid horizontal={false} stroke={theme.hairline} />
              <XAxis
                type="number"
                axisLine={false}
                tickLine={false}
                tickMargin={8}
                tick={theme.axis}
                tickFormatter={(value: number) =>
                  `$${value < 1 ? value.toFixed(2) : value.toFixed(1)}`
                }
              />
              <YAxis
                type="category"
                dataKey="agent_id"
                axisLine={false}
                tickLine={false}
                width={132}
                tick={theme.axis}
              />
              <Tooltip
                cursor={{ fill: theme.paper }}
                contentStyle={theme.tooltip.contentStyle}
                labelStyle={theme.tooltip.labelStyle}
                itemStyle={theme.tooltip.itemStyle}
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const row = payload[0].payload as Row;
                  return (
                    <div style={theme.tooltip.contentStyle}>
                      <p style={{ ...theme.tooltip.labelStyle, margin: 0 }}>
                        {row.agent_id}
                      </p>
                      <p
                        className="numeric"
                        style={{ ...theme.tooltip.itemStyle, margin: 0 }}
                      >
                        ${row.spend.toFixed(4)} spent
                      </p>
                      {row.cap > 0 && (
                        <p
                          className="numeric"
                          style={{ ...theme.tooltip.itemStyle, margin: 0 }}
                        >
                          ${row.cap.toFixed(2)} cap · {row.pct?.toFixed(0)}%
                        </p>
                      )}
                    </div>
                  );
                }}
              />
              <Bar
                dataKey="within"
                stackId="cap"
                fill={theme.ink}
                maxBarSize={24}
                isAnimationActive={false}
                shape={<StackSegment />}
              />
              <Bar
                dataKey="over"
                stackId="cap"
                fill={theme.signal}
                maxBarSize={24}
                isAnimationActive={false}
                shape={<StackSegment />}
              />
              {capped && (
                <Bar
                  dataKey="headroom"
                  stackId="cap"
                  fill={theme.hairline}
                  maxBarSize={24}
                  isAnimationActive={false}
                  shape={<StackSegment />}
                />
              )}
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Model tier split: compact, unboxed, no nested cards. */}
      <div className="mt-6">
        <h3 className="text-[14px] font-medium leading-[20px] text-muted">
          Model Tier
        </h3>

        {tiers.length === 0 ? (
          <p className="mt-2 text-[14px] leading-[20px] text-muted">No model data.</p>
        ) : (
          <div className="mt-4 space-y-4">
            {tiers.slice(0, 3).map((tier) => {
              const total = split.premium.calls + split.cheap.calls;
              const share = total > 0 ? (tier.calls / total) * 100 : 0;
              const cheap = tier.model.toLowerCase().match(/mini|flash|lite/);
              return (
                <div key={tier.model}>
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="truncate font-mono text-[14px] leading-[20px] text-ink">
                      {tier.model}
                    </span>
                    <span className="numeric shrink-0 font-mono text-[14px] leading-[20px] text-muted">
                      {tier.calls} calls · {tier.tokens} tok
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(share)}
                    aria-label={`${tier.model} share of calls`}
                    className="mt-2 h-2 w-full overflow-hidden rounded-lg bg-hairline"
                  >
                    <div
                      className={`h-full rounded-lg ${cheap ? "bg-ink" : "bg-signal"}`}
                      style={{ width: `${Math.min(100, share)}%` }}
                    />
                  </div>
                  <p className="numeric mt-1 font-mono text-[14px] leading-[20px] text-muted">
                    {tier.share_tokens.toFixed(1)}% of tokens
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
