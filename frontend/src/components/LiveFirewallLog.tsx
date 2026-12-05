import { useEffect, useRef } from "react";
import type { StreamEvent } from "@/lib/api";

type LiveFirewallLogProps = {
  logs: StreamEvent[];
  streamConnected: boolean;
  workbenchEnabled: boolean;
};

function badgeColor(type: StreamEvent["type"], reason: string): string {
  if (type === "blocked") return "text-rose-500 dark:text-rose-400";
  if (type === "downgraded") return "text-amber-500 dark:text-amber-400";
  if (type === "mode_changed" || type === "reset") return "text-sky-500 dark:text-sky-400";
  if (reason.toLowerCase().includes("unprotected")) return "text-rose-500 dark:text-rose-400";
  return "text-emerald-600 dark:text-emerald-400";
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
    <section aria-labelledby="live-log-heading" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <h2
            id="live-log-heading"
            className="text-[18px] font-semibold leading-[24px] text-ink"
          >
            Simulation & Firewall Execution Log
          </h2>
          <span className="rounded-md border border-hairline px-2 py-0.5 font-mono text-[12px] text-muted">
            {streamConnected ? "SSE Connected" : "Reconnecting..."}
          </span>
        </div>
        <span
          className={`font-mono text-[12px] ${
            workbenchEnabled
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-rose-600 dark:text-rose-400"
          }`}
        >
          {workbenchEnabled ? "ENFORCEMENT: ACTIVE" : "ENFORCEMENT: BYPASSED (RAW BLEED)"}
        </span>
      </div>

      <div
        ref={containerRef}
        className="h-56 overflow-y-auto rounded-lg border border-hairline bg-surface p-4 font-mono text-[12px] leading-[20px]"
      >
        {logs.length === 0 ? (
          <p className="text-muted">
            Waiting for live proxy or simulation events on /api/stream...
          </p>
        ) : (
          <ul className="space-y-1">
            {logs.map((entry, idx) => (
              <li
                key={`${entry.timestamp}-${entry.agent_id}-${idx}`}
                className="animate-bb-slide-in flex flex-wrap items-baseline gap-2"
              >
                <span className="shrink-0 text-muted">
                  [{formatClock(entry.timestamp)}]
                </span>
                <span className={badgeColor(entry.type, entry.reason)}>
                  {entry.log_line || `${entry.status.toUpperCase()} — ${entry.agent_id}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
