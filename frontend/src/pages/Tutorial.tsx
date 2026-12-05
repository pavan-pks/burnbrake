import { Link } from "react-router-dom";
import { toggleWorkbenchMode, useLiveTelemetry } from "@/lib/liveStore";

const STEPS = [
  {
    step: "01",
    title: "Observe an unprotected bleed",
    whatYouDo: "Leave Guardrails Off and click Continuous demo on Live monitor.",
    whatHappens:
      "Five enterprise agents send frontier (gpt-4o) context windows—including research-bot repeating the same query with growing history.",
    result: "Bill climbs past $2.35 in one batch (~$12k+/mo at 1,000 calls/day).",
    ctaLabel: "Open monitor",
    ctaTo: "/",
  },
  {
    step: "02",
    title: "Flip guardrails on mid-stream",
    whatYouDo: "Click Guardrails: On in the top bar while traffic is still flowing.",
    whatHappens:
      "BurnBrake activates per-agent budget caps, RPM rate limits, auto-downgrade, and the 5-in-5m semantic loop breaker.",
    result: "Protection applies on the very next call with zero restart.",
  },
  {
    step: "03",
    title: "Watch counterfactual spend diverge",
    whatYouDo: "Watch the Counterfactual Spend chart and Firewall execution log.",
    whatHappens:
      "The dashed Signal Vermilion line (Unprotected Cost) climbs while Actual Billed flattens as loops return HTTP 429 and trivial calls downgrade.",
    result: "Net Money Saved updates live on every SSE event (~14 ms block latency).",
    ctaLabel: "View live chart",
    ctaTo: "/",
  },
  {
    step: "04",
    title: "Inspect the 3-step LangGraph cost audit",
    whatYouDo: "Open Cost audit, select an agent, and click Run audit.",
    whatHappens:
      "Node 1 checks pgvector cosine similarity (>0.92) & prompt bloat; Node 2 batch-scores complexity (1–10); Node 3 writes a CFO report.",
    result: "Recoverable waste is itemized without double-counting duplicates.",
    ctaLabel: "Go to cost audit",
    ctaTo: "/audit",
  },
  {
    step: "05",
    title: "Connect your own production agents",
    whatYouDo: "Open Agents and budgets (or SDK docs) and point base_url at BurnBrake.",
    whatHappens:
      "Your OpenAI, Anthropic, or Gemini key passes through in memory while BurnBrake enforces budgets, RPM limits, and loop protection.",
    result: "Active spend circuit breaker with zero SDK lock-in.",
    ctaLabel: "Read SDK docs",
    ctaTo: "/docs",
  },
] as const;

export default function TutorialPage() {
  const { workbenchEnabled, workbenchBusy } = useLiveTelemetry();

  return (
    <div className="animate-bb-fade-up mx-auto max-w-5xl space-y-10">
      <header className="space-y-2 border-b border-hairline pb-6">
        <h1 className="min-w-0 break-words text-[24px] font-semibold leading-[32px] tracking-[-0.02em] text-ink">
          How BurnBrake works in 5 minutes
        </h1>
        <p className="text-[15px] leading-[22px] text-muted">
          Test the live firewall in sandbox mode, inspect a cost autopsy, and connect your
          production agents.
        </p>
      </header>

      {/* Visual Architecture Flow Diagram */}
      <section aria-labelledby="arch-flow-heading" className="space-y-4">
        <h2 id="arch-flow-heading" className="text-[18px] font-semibold text-ink">
          Where BurnBrake sits in your stack
        </h2>
        <div className="grid grid-cols-1 gap-4 rounded-card border border-hairline bg-surface p-6 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1.4fr)_auto_minmax(0,1fr)] md:items-center">
          <div className="rounded-lg border border-hairline bg-paper p-4 space-y-1">
            <p className="font-mono text-[12px] font-medium text-ink">1. Your AI agents</p>
            <p className="text-[13px] text-muted">
              OpenAI SDK, LangChain, or CrewAI sending{" "}
              <code className="font-mono text-ink">X-Agent-ID</code>
            </p>
          </div>

          <div className="hidden text-center font-mono text-[14px] text-muted md:block" aria-hidden>
            ───&gt;
          </div>

          <div className="rounded-lg border border-signal/50 bg-paper p-4 space-y-2">
            <p className="font-mono text-[12px] font-semibold text-signal">
              2. BurnBrake inline firewall
            </p>
            <ul className="space-y-1 font-mono text-[12px] text-ink">
              <li>• Kill switch &amp; budget reservation</li>
              <li>• 5-in-5m pgvector loop breaker (&gt;0.92)</li>
              <li>• Complexity auto-downgrade</li>
              <li>• Live SSE telemetry (/api/stream)</li>
            </ul>
          </div>

          <div className="hidden text-center font-mono text-[14px] text-muted md:block" aria-hidden>
            ───&gt;
          </div>

          <div className="rounded-lg border border-hairline bg-paper p-4 space-y-1">
            <p className="font-mono text-[12px] font-medium text-ink">3. Upstream LLMs</p>
            <p className="text-[13px] text-muted">
              OpenAI, Anthropic, or Gemini via LiteLLM (or HTTP 429 if blocked)
            </p>
          </div>
        </div>
      </section>

      {/* Interactive Live State Control */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-hairline bg-surface p-6">
        <div className="space-y-1">
          <p className="text-[14px] font-medium text-ink">
            Live firewall state:{" "}
            <span className={`font-mono ${workbenchEnabled ? "text-ink" : "text-signal"}`}>
              {workbenchEnabled ? "On (protected)" : "Off (unprotected)"}
            </span>
          </p>
          <p className="text-[14px] leading-[20px] text-muted">
            Toggle guardrails right here to prepare for Step 01 or Step 02
          </p>
        </div>
        <button
          type="button"
          disabled={workbenchBusy}
          onClick={() => void toggleWorkbenchMode()}
          className="min-h-[36px] rounded-lg bg-signal px-4 py-2 font-mono text-[12px] font-medium text-surface transition-colors hover:bg-signal/90 disabled:opacity-50"
        >
          Switch to {workbenchEnabled ? "Off" : "On"}
        </button>
      </div>

      {/* Detailed 5-Step Walkthrough */}
      <ol className="space-y-4">
        {STEPS.map((item) => (
          <li
            key={item.step}
            className="rounded-card border border-hairline bg-surface p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="numeric rounded-md border border-hairline bg-paper px-2.5 py-1 font-mono text-[12px] font-medium text-signal">
                  Step {item.step}
                </span>
                <h2 className="text-[18px] font-medium leading-[24px] text-ink">
                  {item.title}
                </h2>
              </div>
              {"ctaTo" in item && item.ctaTo && (
                <Link
                  to={item.ctaTo}
                  className="min-h-[32px] shrink-0 rounded-lg border border-hairline bg-paper px-3 py-1.5 text-[13px] font-medium text-ink transition-colors hover:border-muted"
                >
                  {item.ctaLabel}
                </Link>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 text-[13px] leading-[20px] md:grid-cols-3">
              <div className="rounded-lg bg-paper p-3 space-y-1">
                <p className="font-mono text-[11px] font-medium text-muted">Action</p>
                <p className="text-ink">{item.whatYouDo}</p>
              </div>
              <div className="rounded-lg bg-paper p-3 space-y-1">
                <p className="font-mono text-[11px] font-medium text-muted">Under the hood</p>
                <p className="text-muted">{item.whatHappens}</p>
              </div>
              <div className="rounded-lg bg-paper p-3 space-y-1">
                <p className="font-mono text-[11px] font-medium text-signal">Outcome</p>
                <p className="text-ink">{item.result}</p>
              </div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
