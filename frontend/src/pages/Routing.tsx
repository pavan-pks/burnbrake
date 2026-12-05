import CustomPromptBox from "@/components/CustomPromptBox";
import { useLiveTelemetry } from "@/lib/liveStore";

const STAGES = [
  {
    step: "01",
    name: "Kill switch",
    rule: "agent_policies.is_paused === true",
    action: "HTTP 429 before provider dispatch",
  },
  {
    step: "02",
    name: "Semantic loop breaker",
    rule: "cosine similarity > 0.92 · >= 3 calls in 5 min",
    action: "Trip circuit_tripped and return HTTP 429",
  },
  {
    step: "03",
    name: "Pre-dispatch reservation",
    rule: "reserved_spend + db_spend >= budget_limit_usd or rpm >= limit",
    action: "Reject atomically before litellm.acompletion",
  },
  {
    step: "04",
    name: "Provider-aware auto-downgrade",
    rule: "auto_downgrade === true and frontier model requested",
    action: "Route to gpt-4o-mini, claude-3-5-haiku, or gemini-3.5-flash-lite",
  },
] as const;

export default function RoutingPage() {
  const { analytics, workbenchEnabled } = useLiveTelemetry();

  return (
    <div className="animate-bb-fade-up space-y-12">
      <header className="space-y-2 border-b border-hairline pb-6">
        <h1 className="min-w-0 break-words text-[28px] font-semibold leading-[36px] tracking-[-0.02em] text-ink">
          Routing pipeline
        </h1>
        <p className="text-[16px] leading-[24px] text-muted">
          Every request entering <code className="font-mono text-ink">/proxy/v1/chat/completions</code>{" "}
          passes through four deterministic gates before touching an upstream model.
        </p>
      </header>

      <section aria-labelledby="pipeline-stages-heading" className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="pipeline-stages-heading" className="text-[18px] font-semibold text-ink">
            Inline firewall sequence
          </h2>
          <span className="font-mono text-[12px] text-muted">
            Current state: {workbenchEnabled ? "Enforced" : "Bypassed (Guardrails off)"} ·{" "}
            {Math.round(analytics?.gateway_overhead_ms ?? 14)} ms block overhead
          </span>
        </div>

        <ol className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          {STAGES.map((stage) => (
            <li
              key={stage.step}
              className="rounded-card border border-hairline bg-surface p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="numeric font-mono text-[12px] font-medium text-signal">
                  Gate {stage.step}
                </span>
                <span className="font-mono text-[12px] text-muted">
                  {workbenchEnabled ? "Active" : "Bypassed"}
                </span>
              </div>
              <h3 className="text-[16px] font-medium text-ink">{stage.name}</h3>
              <p className="font-mono text-[12px] leading-[18px] text-muted">
                {stage.rule}
              </p>
              <p className="text-[13px] leading-[18px] text-ink">{stage.action}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="live-tester-heading" className="space-y-4">
        <h2 id="live-tester-heading" className="text-[18px] font-semibold text-ink">
          Single-request proxy probe
        </h2>
        <div className="max-w-xl">
          <CustomPromptBox />
        </div>
      </section>
    </div>
  );
}
