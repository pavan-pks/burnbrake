"use client";

import type { MetricsResponse } from "@/lib/api";

type SpendTickerProps = {
  metrics: MetricsResponse | null;
};

function formatSpend(value: number): string {
  return `$${value.toFixed(4)}`;
}

function Figure({
  label,
  value,
  accent = false,
}: {
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <div>
      <p className="text-[14px] font-medium leading-[20px] text-muted">
        {label}
      </p>
      <p
        className={`numeric mt-2 font-mono text-[18px] font-semibold leading-[24px] ${
          accent ? "text-signal" : "text-ink"
        }`}
      >
        {value}
      </p>
    </div>
  );
}

export default function SpendTicker({ metrics }: SpendTickerProps) {
  const blocked = metrics?.blocked_calls ?? 0;

  return (
    <div className="flex items-start gap-x-12">
      <Figure
        label="Total Spend"
        value={formatSpend(metrics?.total_spend_usd ?? 0)}
      />
      <Figure
        label="Intercepted Calls"
        value={String(metrics?.total_calls ?? 0)}
      />
      <Figure
        label="Policy Blocks"
        value={String(blocked)}
        accent={blocked > 0}
      />
    </div>
  );
}
