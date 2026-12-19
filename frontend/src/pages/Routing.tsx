import CustomPromptBox from "@/components/CustomPromptBox";
import { useLiveTelemetry } from "@/lib/liveStore";

const GATES = [
  {
    step: "01",
    name: "Vault auth & kill switch",
    rule: "bb_live_ -> bound agent_id · is_paused === true",
    action: "401 if revoked · 429 if paused",
  },
  {
    step: "02",
    name: "Purpose guard",
    rule: "evaluate_purpose(prompt, allowed_purpose)",
    action: "HTTP 403 OFF_SCOPE before dispatch",
  },
  {
    step: "03",
    name: "Loop breaker",
    rule: "in-memory repeat cache + pgvector cosine > 0.92 (5-in-5m)",
    action: "Trip circuit_tripped and return HTTP 429",
  },
  {
    step: "04",
    name: "Atomic cap & RPM",
    rule: "reserved + db_spend >= cap or rpm >= limit",
    action: "Reject atomically with HTTP 429",
  },
  {
    step: "05",
    name: "Downgrade & fallback",
    rule: "complexity router + JSON/tool-call output check",
    action: "Economical tier with auto-retry on frontier",
  },
] as const;

export default function RoutingPage() {
  const { analytics, workbenchEnabled } = useLiveTelemetry();

  return (
    <div className="animate-bb-fade-up space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-hairline pb-6">
        <div className="space-y-1">
          <h1 className="text-[24px] font-semibold tracking-tight text-ink">
            Proxy sandbox
          </h1>
          <p className="text-[13px] text-muted">
            Every request to{" "}
            <code className="font-mono text-ink">/proxy/v1/chat/completions</code>{" "}
            clears five deterministic gates before upstream dispatch.
          </p>
        </div>

        <span className="font-mono text-[12px] text-muted">
          State: {workbenchEnabled ? "Enforced" : "Bypassed"} ·{" "}
          {Math.round(analytics?.gateway_overhead_ms ?? 9)} ms overhead
        </span>
      </header>

      <ol className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {GATES.map((gate) => (
          <li
            key={gate.step}
            className="rounded-card border border-hairline bg-surface p-4"
          >
            <span className="font-mono text-[11px] font-semibold text-signal">
              GATE {gate.step}
            </span>
            <h2 className="mt-1 text-[14px] font-semibold text-ink">
              {gate.name}
            </h2>
            <p className="mt-1.5 font-mono text-[11px] leading-[16px] text-muted">
              {gate.rule}
            </p>
            <p className="mt-2 text-[12px] font-medium text-ink">
              {gate.action}
            </p>
          </li>
        ))}
      </ol>

      <CustomPromptBox />
    </div>
  );
}
