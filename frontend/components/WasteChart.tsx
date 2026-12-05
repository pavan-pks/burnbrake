"use client";

import { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export type WasteChartProps = {
  loopWasteUsd: number;
  overspendUsd: number;
  className?: string;
};

type WasteDatum = {
  label: string;
  value: number;
  color: string;
};

export default function WasteChart({
  loopWasteUsd,
  overspendUsd,
  className,
}: WasteChartProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const data: WasteDatum[] = [
    { label: "Loop Waste", value: loopWasteUsd, color: "#181818" },
    { label: "Model Overspend", value: overspendUsd, color: "#D9381E" },
  ];

  const hasWaste = loopWasteUsd > 0 || overspendUsd > 0;

  return (
    <section
      aria-labelledby="waste-chart-heading"
      className={`flex h-full flex-col rounded-panel border border-hairline bg-surface p-6 ${className ?? ""}`}
    >
      <h2
        id="waste-chart-heading"
        className="text-[18px] font-semibold leading-[24px] text-ink"
      >
        Waste Breakdown
      </h2>

      <div className="mt-6 h-64">
        {!mounted ? (
          <div className="h-full" />
        ) : !hasWaste ? (
          <div className="flex h-full items-center">
            <p className="text-[14px] leading-[20px] text-muted">
              No waste detected.
            </p>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              margin={{ top: 32, right: 8, bottom: 0, left: 0 }}
              barCategoryGap="24%"
            >
              <CartesianGrid vertical={false} stroke="#E5E5E5" />
              <XAxis
                dataKey="label"
                axisLine={false}
                tickLine={false}
                tickMargin={12}
                interval={0}
                tick={{ fill: "#6A6A6A", fontSize: 14 }}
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
                contentStyle={{
                  borderRadius: 8,
                  border: "1px solid #E5E5E5",
                  background: "#FFFFFF",
                  boxShadow: "none",
                  padding: "8px 12px",
                  fontSize: 14,
                }}
                formatter={(value) => [`$${Number(value).toFixed(4)}`, "Waste"]}
              />
              <Bar
                dataKey="value"
                radius={[8, 8, 0, 0]}
                maxBarSize={96}
                isAnimationActive={false}
              >
                <LabelList
                  dataKey="value"
                  position="top"
                  offset={12}
                  fill="#181818"
                  fontSize={14}
                  fontFamily="var(--font-geist-mono)"
                  formatter={(value: unknown) => `$${Number(value).toFixed(2)}`}
                />
                {data.map((entry) => (
                  <Cell key={entry.label} fill={entry.color} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
