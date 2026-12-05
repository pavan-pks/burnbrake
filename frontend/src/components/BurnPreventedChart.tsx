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

function usdTick(value: number): string {
  if (value === 0) return "$0";
  const magnitude = Math.abs(value);
  if (magnitude >= 1) return `$${value.toFixed(2)}`;
  if (Number(value.toFixed(2)) === value) return `$${value.toFixed(2)}`;
  if (Number(value.toFixed(3)) === value) return `$${value.toFixed(3)}`;
  return `$${value.toFixed(4)}`;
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
        clock: point.label,
        unprotected: point.cumulative_unprotected_usd,
        actual: point.cumulative_actual_usd,
        blocked: point.is_blocked,
      })),
    [series],
  );

  const tickInterval = Math.max(0, Math.ceil(data.length / 6) - 1);

  return (
    <section aria-labelledby="burn-chart-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2
          id="burn-chart-heading"
          className="text-[18px] font-semibold leading-[24px] text-ink"
        >
          Counterfactual Spend: Unprotected vs. Actual Billed With BurnBrake
        </h2>
        <span className="text-[12px] text-muted">
          What raw gpt-4o would bill vs. BurnBrake enforced spend
        </span>
      </div>

      <div className="mt-6 h-64">
        {!mounted ? (
          <div className="h-full" />
        ) : data.length === 0 ? (
          <div className="flex h-full items-center">
            <p className="text-[14px] leading-[20px] text-muted">
              No calls intercepted yet. Toggle Guardrails or click Simulate Traffic.
            </p>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id="unprotectedFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={theme.signal} stopOpacity={0.22} />
                  <stop offset="100%" stopColor={theme.signal} stopOpacity={0} />
                </linearGradient>
                <linearGradient id="actualFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={theme.ink} stopOpacity={0.18} />
                  <stop offset="100%" stopColor={theme.ink} stopOpacity={0} />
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
                width={72}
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
                  name === "unprotected"
                    ? "Unprotected Cost"
                    : "Actual Billed (BurnBrake)",
                ]}
              />
              <Legend
                verticalAlign="top"
                align="right"
                height={32}
                iconType="plainline"
                formatter={(value) => (
                  <span className="text-[14px]" style={{ color: theme.muted }}>
                    {value === "unprotected"
                      ? "Unprotected Cost"
                      : "Actual Billed With BurnBrake"}
                  </span>
                )}
              />

              <Area
                type="monotone"
                dataKey="unprotected"
                stroke={theme.signal}
                strokeWidth={1.75}
                strokeDasharray="4 4"
                fill="url(#unprotectedFill)"
                isAnimationActive={false}
                dot={false}
                activeDot={{ r: 3, fill: theme.signal, stroke: theme.surface }}
              />
              <Area
                type="monotone"
                dataKey="actual"
                stroke={theme.ink}
                strokeWidth={2}
                fill="url(#actualFill)"
                isAnimationActive={false}
                dot={false}
                activeDot={{ r: 3, fill: theme.ink, stroke: theme.surface }}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
