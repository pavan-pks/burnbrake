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
import type { ModelTier } from "@/lib/api";
import { useChartTheme } from "@/lib/chartTheme";

type ModelSpendChartProps = {
  tiers: ModelTier[];
  title?: string;
  subtitle?: string;
};

type ModelRow = {
  model: string;
  spend: number;
  saved: number;
  calls: number;
  tokens: number;
};

export default function ModelSpendChart({
  tiers,
  title = "Spend vs. prevented by model",
  subtitle = "Actual billed vs. counterfactual savings per model tier",
}: ModelSpendChartProps) {
  const [mounted, setMounted] = useState(false);
  const theme = useChartTheme();

  useEffect(() => {
    setMounted(true);
  }, []);

  const data = useMemo<ModelRow[]>(
    () =>
      [...tiers]
        .sort((a, b) => b.spend_usd + b.saved_usd - (a.spend_usd + a.saved_usd))
        .slice(0, 6)
        .map((tier) => ({
          model: tier.model,
          spend: Number(tier.spend_usd.toFixed(6)),
          saved: Number(tier.saved_usd.toFixed(6)),
          calls: tier.calls,
          tokens: tier.tokens,
        })),
    [tiers],
  );

  const chartHeight = Math.max(200, data.length * 48);

  return (
    <section aria-labelledby="model-spend-chart-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2
          id="model-spend-chart-heading"
          className="text-[18px] font-semibold leading-[24px] text-ink"
        >
          {title}
        </h2>
        <span className="text-[12px] text-muted">{subtitle}</span>
      </div>

      <div className="mt-6" style={{ height: chartHeight }}>
        {!mounted ? (
          <div className="h-full" />
        ) : data.length === 0 ? (
          <div className="flex h-full items-center">
            <p className="text-[14px] leading-[20px] text-muted">
              No model tier traffic recorded yet.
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
                dataKey="model"
                axisLine={false}
                tickLine={false}
                width={148}
                tick={theme.axis}
              />
              <Tooltip
                cursor={{ fill: theme.paper }}
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const row = payload[0].payload as ModelRow;
                  return (
                    <div style={theme.tooltip.contentStyle}>
                      <p style={{ ...theme.tooltip.labelStyle, margin: 0 }}>
                        {row.model}
                      </p>
                      <p
                        className="numeric"
                        style={{ ...theme.tooltip.itemStyle, margin: 0 }}
                      >
                        ${row.spend.toFixed(4)} billed · ${row.saved.toFixed(4)} prevented
                      </p>
                      <p
                        className="numeric"
                        style={{ ...theme.tooltip.itemStyle, margin: 0 }}
                      >
                        {row.calls.toLocaleString()} calls ·{" "}
                        {row.tokens.toLocaleString()} tokens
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
                dataKey="spend"
                name="Actual billed"
                fill={theme.ink}
                radius={[0, 6, 6, 0]}
                maxBarSize={16}
                isAnimationActive={false}
              />
              <Bar
                dataKey="saved"
                name="Prevented spend"
                fill={theme.signal}
                radius={[0, 6, 6, 0]}
                maxBarSize={16}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
