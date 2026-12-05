import { useState } from "react";
import type { Analytics } from "@/lib/api";

type SavingsCardProps = {
  analytics: Analytics | null;
};

export default function SavingsCard({ analytics }: SavingsCardProps) {
  const [copiedMd, setCopiedMd] = useState(false);

  const unprotected = analytics?.total_unprotected_usd ?? 0;
  const billed = analytics?.total_burn_usd ?? 0;
  const saved = analytics?.total_saved_usd ?? 0;
  const pct = analytics?.savings_rate_pct ?? 0;
  const blocked = analytics?.blocked_calls ?? 0;
  const overhead = analytics?.gateway_overhead_ms ?? 14;
  const totalCalls = analytics?.series.length ?? 0;

  // Transparent 30-day projection at 1,000 calls/day scaled from observed session average
  const avgSavedPerCall = totalCalls > 0 ? saved / totalCalls : 0;
  const projected30dSaved = avgSavedPerCall * 1_000 * 30;

  const downloadSvg = () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="680" height="220" viewBox="0 0 680 220">
  <rect width="680" height="220" rx="16" fill="#161618" stroke="#2a2a2e"/>
  <text x="28" y="42" fill="#f4f4f5" font-family="ui-monospace, monospace" font-size="18" font-weight="600">BurnBrake · AI Spend Firewall Certificate</text>
  <text x="28" y="66" fill="#a1a1a6" font-family="ui-monospace, monospace" font-size="12">Live telemetry from /api/analytics</text>
  <text x="28" y="114" fill="#a1a1a6" font-family="ui-monospace, monospace" font-size="12">Unprotected Baseline</text>
  <text x="28" y="140" fill="#f4f4f5" font-family="ui-monospace, monospace" font-size="24" font-weight="600">$${unprotected.toFixed(4)}</text>
  <text x="240" y="114" fill="#a1a1a6" font-family="ui-monospace, monospace" font-size="12">Actual Billed</text>
  <text x="240" y="140" fill="#f4f4f5" font-family="ui-monospace, monospace" font-size="24" font-weight="600">$${billed.toFixed(4)}</text>
  <text x="430" y="114" fill="#a1a1a6" font-family="ui-monospace, monospace" font-size="12">Net Saved (${pct.toFixed(1)}%)</text>
  <text x="430" y="140" fill="#ff5c3d" font-family="ui-monospace, monospace" font-size="24" font-weight="600">$${saved.toFixed(4)}</text>
  <text x="28" y="188" fill="#a1a1a6" font-family="ui-monospace, monospace" font-size="12">Blocked calls: ${blocked} · Gateway overhead: ${Math.round(overhead)} ms</text>
</svg>`;
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "burnbrake-savings-card.svg";
    link.click();
    URL.revokeObjectURL(url);
  };

  const copyMarkdown = async () => {
    const md = `### BurnBrake Spend Summary
| Metric | Value |
| --- | --- |
| Unprotected baseline | $${unprotected.toFixed(4)} |
| Actual billed | $${billed.toFixed(4)} |
| Net saved | $${saved.toFixed(4)} (${pct.toFixed(1)}%) |
| Blocked calls | ${blocked} (${Math.round(overhead)} ms gateway check) |
| Projected 30d savings (at 1k calls/day) | $${Math.round(projected30dSaved).toLocaleString()} |`;
    try {
      await navigator.clipboard.writeText(md);
      setCopiedMd(true);
      setTimeout(() => setCopiedMd(false), 1800);
    } catch {
      /* Clipboard unavailable. */
    }
  };

  return (
    <section
      aria-labelledby="savings-card-heading"
      className="rounded-card border border-hairline bg-surface p-6 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 id="savings-card-heading" className="text-[16px] font-medium text-ink">
            Shareable savings card
          </h2>
          <p className="text-[13px] text-muted">
            Export live spend and savings telemetry as an SVG certificate or Markdown table
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void copyMarkdown()}
            className="min-h-[36px] rounded-lg border border-hairline bg-paper px-3 py-2 font-mono text-[12px] font-medium text-ink transition-colors hover:border-muted"
          >
            {copiedMd ? "Copied Markdown" : "Copy Markdown"}
          </button>
          <button
            type="button"
            onClick={downloadSvg}
            className="min-h-[36px] rounded-lg border border-hairline bg-paper px-3 py-2 font-mono text-[12px] font-medium text-ink transition-colors hover:border-muted"
          >
            Download SVG
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 rounded-lg border border-hairline bg-paper p-4 font-mono sm:grid-cols-4">
        <div>
          <p className="text-[12px] text-muted">Unprotected</p>
          <p className="numeric mt-1 text-[16px] font-semibold text-ink">
            ${unprotected.toFixed(4)}
          </p>
        </div>
        <div>
          <p className="text-[12px] text-muted">Actual billed</p>
          <p className="numeric mt-1 text-[16px] font-semibold text-ink">
            ${billed.toFixed(4)}
          </p>
        </div>
        <div>
          <p className="text-[12px] text-muted">Net saved</p>
          <p className="numeric mt-1 text-[16px] font-semibold text-signal">
            ${saved.toFixed(4)} ({pct.toFixed(1)}%)
          </p>
        </div>
        <div>
          <p className="text-[12px] text-muted">30d run-rate (1k/day)</p>
          <p className="numeric mt-1 text-[16px] font-semibold text-ink">
            {totalCalls > 0 ? `$${Math.round(projected30dSaved).toLocaleString()}` : "—"}
          </p>
        </div>
      </div>
    </section>
  );
}
