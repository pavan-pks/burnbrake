"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useChartTheme } from "@/lib/chartTheme";
import type { TelemetryPoint } from "@/lib/api";

type BurnPreventedChartProps = {
  series: TelemetryPoint[];
};

function formatClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function usdTick(value: number): string {
  return `$${value < 1 ? value.toFixed(2) : value.toFixed(1)}`;
}

export default function BurnPreventedChart({ series }: BurnPreventedChartProps) {
  const [mounted, setMounted] = useState(false);
  const theme = useChartTheme();

  useEffect(() => {
    setMounted(true);
  }, []);

  const data = useMemo(
    () =>
      series.map((point) => ({
        t: point.t,
        clock: formatClock(point.t),
        burn: point.burn_usd,
        prevented: point.prevented_usd,
      })),
    [series],
  );

  // The x axis only needs a handful of labels; too many and they collide.
  const tickInterval = Math.max(0, Math.ceil(data.length / 6) - 1);

  return (
    <section aria-labelledby="burn-chart-heading">
      <h2
        id="burn-chart-heading"
        className="text-[18px] font-semibold leading-[24px] text-ink"
      >
        Cumulative Burn vs Prevented
      </h2>

      <div className="mt-6 h-64">
        {!mounted ? (
          <div className="h-full" />
        ) : data.length === 0 ? (
          <div className="flex h-full items-center">
            <p className="text-[14px] leading-[20px] text-muted">
              No calls intercepted yet.
            </p>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id="burnFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={theme.ink} stopOpacity={0.18} />
                  <stop offset="100%" stopColor={theme.ink} stopOpacity={0} />
                </linearGradient>
                <linearGradient id="preventedFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={theme.signal} stopOpacity={0.24} />
                  <stop offset="100%" stopColor={theme.signal} stopOpacity={0} />
                </linearGradient>
              </defs>

              <CartesianGrid vertical={false} stroke={theme.hairline} />
              <XAxis
                dataKey="clock"
                axisLine={false}
                tickLine={false}
                tickMargin={12}
                interval={tickInterval}
                tick={theme.axis}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                tickMargin={12}
                width={64}
                tick={theme.axis}
                tickFormatter={usdTick}
              />
              <Tooltip
                cursor={{ stroke: theme.hairline }}
                contentStyle={theme.tooltip.contentStyle}
                labelStyle={theme.tooltip.labelStyle}
                itemStyle={theme.tooltip.itemStyle}
                formatter={(value, name) => [
                  value === null || value === undefined
                    ? "Unavailable"
                    : `$${Number(value).toFixed(4)}`,
                  name === "burn" ? "Burn" : "Prevented",
                ]}
              />
              <Legend
                verticalAlign="top"
                align="right"
                height={32}
                iconType="plainline"
                formatter={(value) => (
                  <span className="text-[14px]" style={{ color: theme.muted }}>
                    {value === "burn" ? "Burn" : "Prevented"}
                  </span>
                )}
              />

              <Area
                type="monotone"
                dataKey="burn"
                stroke={theme.ink}
                strokeWidth={1.5}
                fill="url(#burnFill)"
                isAnimationActive={false}
                dot={false}
                activeDot={{ r: 3, fill: theme.ink, stroke: theme.surface }}
              />
              <Area
                type="monotone"
                dataKey="prevented"
                stroke={theme.signal}
                strokeWidth={1.5}
                strokeDasharray="4 4"
                fill="url(#preventedFill)"
                isAnimationActive={false}
                dot={false}
                activeDot={{ r: 3, fill: theme.signal, stroke: theme.surface }}
                connectNulls={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
