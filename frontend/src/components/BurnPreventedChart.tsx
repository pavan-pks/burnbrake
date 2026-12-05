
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

/**
 * Y-axis money labels.
 *
 * Real spend often lands under a cent, and rounding those to 2 decimals prints
 * the same label twice ("$0.01" for both 0.008 and 0.012). Scale the precision
 * to the magnitude so every tick is distinguishable.
 */
function usdTick(value: number): string {
  if (value === 0) return "$0";
  const magnitude = Math.abs(value);
  // Pick the *fewest* decimals that still distinguish the tick, rather than a
  // fixed precision per magnitude band. Recharts hands these values over
  // already rounded (0.006 arrives as 0.006, not 0.0060), so a band keyed on
  // "< 0.01" would print four decimals for a value that only has three and
  // produce a misleading trailing zero.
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
        burn: point.cumulative_spend_usd,
        prevented: point.cumulative_saved_usd,
        blocked: point.is_blocked,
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
