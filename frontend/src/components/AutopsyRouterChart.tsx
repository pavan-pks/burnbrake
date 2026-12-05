import { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { RouterFlag } from "@/lib/api";
import { useChartTheme } from "@/lib/chartTheme";

type AutopsyRouterChartProps = {
  flags: RouterFlag[];
  error: string | null;
};

type CallCompareDatum = {
  label: string;
  actual: number;
  mini: number;
  overspend: number;
  model: string;
  complexity: number;
};

export default function AutopsyRouterChart({
  flags,
  error,
}: AutopsyRouterChartProps) {
  const [mounted, setMounted] = useState(false);
  const theme = useChartTheme();

  useEffect(() => {
    setMounted(true);
  }, []);

  const data = useMemo<CallCompareDatum[]>(
    () =>
      [...flags]
        .sort((a, b) => b.overspend_usd - a.overspend_usd)
        .slice(0, 8)
        .map((flag) => ({
          label: `#${flag.call_id}`,
          actual: Number(flag.cost_actual_usd.toFixed(6)),
          mini: Number(flag.cost_mini_usd.toFixed(6)),
          overspend: Number(flag.overspend_usd.toFixed(6)),
          model: flag.model_used,
          complexity: flag.complexity_score,
        })),
    [flags],
  );

  return (
    <section
      aria-labelledby="router-chart-heading"
      className="flex h-full flex-col rounded-panel border border-hairline bg-surface p-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3
          id="router-chart-heading"
          className="text-[18px] font-semibold leading-[24px] text-ink"
        >
          Call cost: frontier vs. downgraded
        </h3>
        <span className="text-[12px] text-muted">
          Top overspent calls from complexity scorer
        </span>
      </div>

      <div className="mt-6 h-64">
        {!mounted ? (
          <div className="h-full" />
        ) : error ? (
          <div className="flex h-full items-center">
            <p className="text-[14px] leading-[20px] text-signal">
              Model routing stage failed: {error}
            </p>
          </div>
        ) : data.length === 0 ? (
          <div className="flex h-full items-center">
            <p className="text-[14px] leading-[20px] text-muted">
              No model overspend flags in this autopsy.
            </p>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
              barCategoryGap="24%"
            >
              <CartesianGrid vertical={false} stroke={theme.hairline} />
              <XAxis
                dataKey="label"
                axisLine={false}
                tickLine={false}
                tickMargin={8}
                tick={theme.axis}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                tickMargin={8}
                width={64}
                tick={theme.axis}
                tickFormatter={(value: number) => `$${value.toFixed(4)}`}
              />
              <Tooltip
                cursor={{ fill: theme.paper }}
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const row = payload[0].payload as CallCompareDatum;
                  return (
                    <div style={theme.tooltip.contentStyle}>
                      <p style={{ ...theme.tooltip.labelStyle, margin: 0 }}>
                        Call {row.label} ({row.model}, {row.complexity}/10)
                      </p>
                      <p
                        className="numeric"
                        style={{ ...theme.tooltip.itemStyle, margin: 0 }}
                      >
                        Actual: ${row.actual.toFixed(4)} · Mini: ${row.mini.toFixed(4)}
                      </p>
                      <p
                        className="numeric"
                        style={{ ...theme.tooltip.itemStyle, margin: 0 }}
                      >
                        Overspend: ${row.overspend.toFixed(4)}
                      </p>
                    </div>
                  );
                }}
              />
              <Legend
                verticalAlign="top"
                align="right"
                height={32}
                iconType="plainline"
                wrapperStyle={{ fontSize: 12, fontFamily: theme.axis.fontFamily }}
              />
              <Bar
                dataKey="actual"
                name="Actual billed"
                fill={theme.signal}
                radius={[6, 6, 0, 0]}
                maxBarSize={24}
                isAnimationActive={false}
              />
              <Bar
                dataKey="mini"
                name="Mini tier"
                fill={theme.ink}
                radius={[6, 6, 0, 0]}
                maxBarSize={24}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
