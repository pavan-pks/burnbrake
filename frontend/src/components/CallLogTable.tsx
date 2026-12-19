
import { useEffect, useRef, useState } from "react";
import { IconInspect, IconX } from "@/components/icons";
import type { CallRecord } from "@/lib/api";

type CallLogTableProps = {
  calls: CallRecord[];
};

function formatTime(timestamp: string): string {
  if (!timestamp) return "—";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatCost(value: number): string {
  return `$${value.toFixed(4)}`;
}

const COLUMNS = ["Time", "Agent", "Model", "Prompt", "Tokens", "Cost"] as const;

const COLUMN_WIDTHS: Record<(typeof COLUMNS)[number], string> = {
  Time: "w-24",
  Agent: "w-40",
  Model: "w-40",
  Prompt: "w-auto",
  Tokens: "w-32",
  Cost: "w-28",
};

export default function CallLogTable({ calls }: CallLogTableProps) {
  const [inspected, setInspected] = useState<CallRecord | null>(null);

  return (
    <section aria-labelledby="call-log-heading">
      <h2
        id="call-log-heading"
        className="text-[18px] font-semibold leading-[24px] text-ink"
      >
        Call log
      </h2>

      {calls.length === 0 ? (
        <p className="mt-6 text-[14px] leading-[20px] text-muted">
          No calls intercepted yet.
        </p>
      ) : (
        <div className="mt-6 max-h-[880px] w-full max-w-full overflow-auto [contain:paint]">
          <table className="w-full min-w-[840px] table-fixed border-collapse text-left">
            <thead className="sticky top-0 z-10 bg-paper">
              <tr>
                {COLUMNS.map((column) => (
                  <th
                    key={column}
                    scope="col"
                    className={`pb-4 text-[14px] font-medium leading-[20px] text-muted ${COLUMN_WIDTHS[column]}`}
                  >
                    {column}
                  </th>
                ))}
                <th scope="col" className="w-6 pb-4">
                  <span className="sr-only">Inspect</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {calls.map((call) => (
                <tr
                  key={call.id}
                  tabIndex={0}
                  className="reveal-trigger group align-top transition-colors hover:bg-surface focus:bg-surface focus:outline-none"
                >
                  <td className="numeric whitespace-nowrap py-4 pr-6 font-mono text-[14px] leading-[20px] text-muted">
                    {formatTime(call.timestamp)}
                  </td>
                  <td className="py-4 pr-6 text-[14px] leading-[20px] text-ink">
                    {call.agent_id}
                  </td>
                  <td className="py-4 pr-6 font-mono text-[14px] leading-[20px] text-muted">
                    {call.model}
                  </td>
                  <td className="py-4 pr-6 text-[14px] leading-[20px] text-ink">
                    <span className="block truncate">{call.prompt}</span>
                  </td>
                  <td className="numeric whitespace-nowrap py-4 pr-6 font-mono text-[14px] leading-[20px] text-muted">
                    {call.is_blocked ? (
                      <span
                        className="font-sans text-[12px] font-medium text-signal"
                        title={call.block_reason || undefined}
                      >
                        {call.block_reason?.includes("OFF_SCOPE")
                          ? "Blocked (403)"
                          : "Blocked (429)"}
                      </span>
                    ) : (
                      `${call.tokens_in} / ${call.tokens_out}`
                    )}
                  </td>
                  <td className="numeric whitespace-nowrap py-4 pr-6 font-mono text-[14px] leading-[20px] text-ink">
                    {call.is_blocked ? (
                      <span className="text-signal">
                        Saved {formatCost(call.saved_usd)}
                      </span>
                    ) : (
                      formatCost(call.cost_usd)
                    )}
                  </td>
                  <td className="py-2 text-right">
                    <button
                      type="button"
                      onClick={() => setInspected(call)}
                      aria-label={`Inspect call ${call.id}`}
                      className="reveal inline-flex items-center justify-center rounded-lg p-1 text-muted transition-colors hover:text-ink focus:text-ink"
                    >
                      <IconInspect />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {inspected && (
        <InspectDialog call={inspected} onClose={() => setInspected(null)} />
      )}
    </section>
  );
}

function InspectDialog({
  call,
  onClose,
}: {
  call: CallRecord;
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/20 p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="inspect-title"
        onClick={(event) => event.stopPropagation()}
        className="max-h-[80vh] w-full max-w-xl overflow-y-auto rounded-dialog border border-hairline bg-surface p-8"
      >
        <div className="flex items-start justify-between gap-8">
          <div className="min-w-0">
            <h3
              id="inspect-title"
              className="text-[18px] font-semibold leading-[24px] text-ink"
            >
              Call {call.id}
            </h3>
            <p className="mt-1 font-mono text-[14px] leading-[20px] text-muted">
              {call.agent_id} · {call.model}
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1 text-muted transition-colors hover:text-ink"
          >
            <IconX />
          </button>
        </div>

        <p className="mt-8 whitespace-pre-wrap text-[16px] leading-[24px] text-ink">
          {call.prompt || "No prompt recorded."}
        </p>

        <dl className="mt-8 grid grid-cols-2 gap-x-8 gap-y-6">
          <div>
            <dt className="sr-only">Time</dt>
            <dd className="numeric font-mono text-[14px] leading-[20px] text-muted">
              {formatTime(call.timestamp)}
            </dd>
          </div>
          <div>
            <dt className="sr-only">Task</dt>
            <dd className="font-mono text-[14px] leading-[20px] text-muted">
              {call.task_id || "—"}
            </dd>
          </div>
          <div>
            <dt className="sr-only">Tokens</dt>
            <dd
              className={`numeric font-mono text-[14px] leading-[20px] ${
                call.is_blocked ? "text-signal" : "text-muted"
              }`}
            >
              {call.is_blocked
                ? "Blocked (HTTP 429)"
                : `${call.tokens_in} in / ${call.tokens_out} out`}
            </dd>
          </div>
          <div>
            <dt className="sr-only">Cost</dt>
            <dd
              className={`numeric font-mono text-[14px] leading-[20px] ${
                call.is_blocked ? "text-signal" : "text-muted"
              }`}
            >
              {call.is_blocked
                ? `$0.0000 billed (${formatCost(call.saved_usd)} saved)`
                : formatCost(call.cost_usd)}
            </dd>
          </div>
          <div>
            <dt className="sr-only">Latency</dt>
            <dd className="numeric font-mono text-[14px] leading-[20px] text-muted">
              {call.latency_ms} ms
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
