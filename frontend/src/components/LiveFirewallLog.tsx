import { useEffect, useRef } from "react";
import type { StreamEvent } from "@/lib/api";

type LiveFirewallLogProps = {
  logs: StreamEvent[];
  streamConnected: boolean;
  workbenchEnabled: boolean;
};

function lineTone(type: StreamEvent["type"], reason: string): string {
  if (type === "blocked") return "text-signal font-medium";
  if (reason.toLowerCase().includes("unprotected")) return "text-signal";
  if (type === "downgraded") return "text-ink";
  return "text-muted";
}

function formatClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "--:--:--";
  return date.toLocaleTimeString("en-GB", { hour12: false });
}

export default function LiveFirewallLog({
  logs,
  streamConnected,
  workbenchEnabled,
}: LiveFirewallLogProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [logs.length]);

  return (
    <section aria-labelledby="live-log-heading" className="rounded-card border border-hairline bg-surface p-6 space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-3">
          <h2
            id="live-log-heading"
            className="text-[18px] font-semibold leading-[24px] text-ink"
          >
            Firewall execution log
          </h2>
          <span className="font-mono text-[12px] text-muted">
            {streamConnected ? "SSE connected" : "Reconnecting"}
          </span>
        </div>
        <span
          className={`font-mono text-[12px] ${
            workbenchEnabled ? "text-muted" : "text-signal"
          }`}
        >
          {workbenchEnabled ? "Enforcement active" : "Enforcement bypassed"}
        </span>
      </div>

      <div
        ref={containerRef}
        role="log"
        aria-live="polite"
        aria-label="Firewall execution log"
        className="h-56 overflow-y-auto rounded-lg border border-hairline bg-paper p-4 font-mono text-[12px] leading-[20px]"
      >
        {logs.length === 0 ? (
          <p className="text-muted">
            Waiting for proxy or simulation events on /api/stream
          </p>
        ) : (
          <ul className="space-y-1">
            {logs.map((entry, idx) => (
              <li
                key={`${entry.timestamp}-${entry.agent_id}-${idx}`}
                className="animate-bb-slide-in flex flex-wrap items-baseline gap-2"
              >
                <span className="numeric shrink-0 text-muted">
                  [{formatClock(entry.timestamp)}]
                </span>
                <span className={lineTone(entry.type, entry.reason)}>
                  {entry.log_line || `${entry.status} — ${entry.agent_id}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
