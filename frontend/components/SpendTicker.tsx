"use client";

import type { Analytics } from "@/lib/api";

type SpendTickerProps = {
  analytics: Analytics | null;
};

function Figure({
  label,
  value,
  accent = false,
  muted = false,
}: {
  label: string;
  value: string;
  accent?: boolean;
  muted?: boolean;
}) {
  return (
    <div className="min-w-0">
      <p className="text-[14px] font-medium leading-[20px] text-muted">{label}</p>
      <p
        className={`numeric mt-2 whitespace-nowrap font-mono text-[16px] font-semibold leading-[24px] sm:text-[18px] ${
          accent ? "text-signal" : muted ? "text-muted" : "text-ink"
        }`}
      >
        {value}
      </p>
    </div>
  );
}

function compact(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(Math.round(value));
}

export default function SpendTicker({ analytics }: SpendTickerProps) {
  const prevented = analytics?.prevented_usd ?? null;
  const savings = analytics?.savings_rate_pct ?? null;

  return (
    <div className="grid grid-cols-2 gap-x-8 gap-y-8 sm:grid-cols-3 lg:grid-cols-5 lg:gap-x-12">
      <Figure
        label="Total Burn"
        value={`$${(analytics?.total_burn_usd ?? 0).toFixed(4)}`}
      />
      <Figure
        label="Spend Prevented"
        value={prevented === null ? "—" : `$${prevented.toFixed(4)}`}
        muted={prevented === null}
      />
      <Figure
        label="Savings Rate"
        value={savings === null ? "—" : `${savings.toFixed(1)}%`}
        muted={savings === null}
      />
      <Figure label="Total Tokens" value={compact(analytics?.total_tokens ?? 0)} />
      <Figure
        label="Avg Latency"
        value={analytics ? `${Math.round(analytics.avg_latency_ms)} ms` : "—"}
        muted={!analytics || analytics.avg_latency_ms === 0}
      />
    </div>
  );
}
