import type { Analytics, SpendProjection } from "@/lib/api";

type SpendTickerProps = {
  analytics: Analytics | null;
  projection?: SpendProjection | null;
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
      <p className="truncate text-[12px] font-medium leading-[16px] text-muted">
        {label}
      </p>
      <p
        className={`numeric mt-1.5 whitespace-nowrap font-mono text-[18px] font-semibold leading-[26px] sm:text-[20px] ${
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

export default function SpendTicker({ analytics, projection }: SpendTickerProps) {
  const unprotected = analytics?.total_unprotected_usd ?? 0;
  const billed = analytics?.total_burn_usd ?? 0;
  const saved = analytics?.total_saved_usd ?? null;
  const pct = analytics?.savings_rate_pct ?? null;

  const projText = projection
    ? projection.hours_to_cap_exhaustion !== null
      ? `$${projection.projected_24h_usd.toFixed(2)} (${projection.hours_to_cap_exhaustion.toFixed(1)}h cap)`
      : `$${projection.projected_24h_usd.toFixed(2)}`
    : "—";

  return (
    <div className="grid grid-cols-2 gap-6 sm:grid-cols-3 lg:grid-cols-6">
      <Figure
        label="Total unprotected"
        value={`$${unprotected.toFixed(4)}`}
        muted={!analytics}
      />
      <Figure
        label="Actual billed"
        value={`$${billed.toFixed(4)}`}
        muted={!analytics}
      />
      <Figure
        label="Net money saved"
        value={
          saved === null
            ? "—"
            : `$${saved.toFixed(4)} (${(pct ?? 0).toFixed(1)}%)`
        }
        accent={(saved ?? 0) > 0}
        muted={saved === null}
      />
      <Figure
        label="Projected 24h"
        value={projText}
        accent={
          projection?.hours_to_cap_exhaustion !== null &&
          projection?.hours_to_cap_exhaustion !== undefined &&
          projection.hours_to_cap_exhaustion < 24
        }
        muted={!projection}
      />
      <Figure label="Total tokens" value={compact(analytics?.total_tokens ?? 0)} />
      <Figure
        label="Avg latency"
        value={analytics ? `${Math.round(analytics.avg_latency_ms)} ms` : "—"}
        muted={!analytics || analytics.avg_latency_ms === 0}
      />
    </div>
  );
}
