import { Link } from "react-router-dom";
import { API_BASE_URL } from "@/lib/api";
import { toggleWorkbenchMode, useLiveTelemetry } from "@/lib/liveStore";

const STEPS = [
  {
    step: "01",
    title: "Observe an Unprotected Bleed",
    body: "Start with Guardrails OFF (the default state). On Monitor, click Simulate Traffic to watch 5 enterprise agents (research-bot, rag-indexer, sql-analyst, summary-bot, support-triage) burn ~$2.35 in seconds at raw gpt-4o rates with zero loop or budget protection.",
    ctaLabel: "Open Monitor",
    ctaTo: "/",
  },
  {
    step: "02",
    title: "Flip Workbench Guardrails ON",
    body: "Toggle Guardrails: ON (Protected) in the top header. BurnBrake immediately arms per-agent budget caps, RPM rate limiters, automatic model downgrade to Flash-Lite/Mini, and the 5-in-5m semantic loop circuit breaker.",
  },
  {
    step: "03",
    title: "Watch the Counterfactual Divergence",
    body: "Run Simulate Traffic again with Guardrails ON. Watch the Counterfactual Spend chart split in real time: the dashed red Unprotected Cost line climbs while Actual Billed With BurnBrake stays flat, and the Execution Log prints live DOWNGRADED and BLOCKED events.",
    ctaLabel: "View Live Chart",
    ctaTo: "/",
  },
  {
    step: "04",
    title: "Run the 3-Step Cost Audit & Autopsy Report",
    body: "Visit Audit to inspect the live agent graph, semantic duplicate flags (>92% cosine similarity), and batched complexity scores. Then open Report to read the executive Cost Autopsy Report and apply 1-click fixes.",
    ctaLabel: "Go to Audit Lab",
    ctaTo: "/audit",
  },
  {
    step: "05",
    title: "Connect Your Own Production Agents",
    body: "Point any OpenAI SDK, LangChain, or CrewAI agent at BurnBrake's /proxy/v1 endpoint with your provider API key and X-Agent-ID header. BurnBrake enforces your policies before dispatching to OpenAI, Anthropic, or Gemini.",
    ctaLabel: "Read Integration Docs",
    ctaTo: "/docs",
  },
] as const;

export default function TutorialPage() {
  const { workbenchEnabled, workbenchBusy } = useLiveTelemetry();

  return (
    <div className="mx-auto max-w-4xl space-y-10">
      <header className="space-y-3 border-b border-hairline pb-6">
        <p className="font-mono text-[12px] uppercase tracking-wider text-signal">
          Interactive Walkthrough
        </p>
        <h1 className="text-[28px] font-bold leading-[34px] tracking-[-0.02em] text-ink">
          How to Use BurnBrake in 5 Minutes
        </h1>
        <p className="text-[15px] leading-[22px] text-muted">
          Follow these five steps to see how BurnBrake stops runaway loops, downgrades
          overprovisioned frontier calls, and enforces per-agent spend caps in real time.
        </p>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-hairline bg-surface p-5">
        <div>
          <p className="text-[14px] font-medium text-ink">
            Current Firewall State:{" "}
            <span
              className={`font-mono ${
                workbenchEnabled
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-rose-600 dark:text-rose-400"
              }`}
            >
              {workbenchEnabled ? "ON (Protected)" : "OFF (Unprotected)"}
            </span>
          </p>
          <p className="mt-1 text-[13px] text-muted">
            You can toggle guardrails live right here while walking through the steps.
          </p>
        </div>
        <button
          type="button"
          disabled={workbenchBusy}
          onClick={() => void toggleWorkbenchMode()}
          className="rounded-lg bg-signal px-4 py-2 font-mono text-[12px] font-semibold text-surface transition-colors hover:bg-signal/90 disabled:opacity-50"
        >
          Switch to {workbenchEnabled ? "OFF" : "ON"}
        </button>
      </div>

      <ol className="space-y-6">
        {STEPS.map((item) => (
          <li
            key={item.step}
            className="rounded-card border border-hairline bg-surface p-6 space-y-3"
          >
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="rounded-md bg-paper px-2.5 py-1 font-mono text-[12px] font-bold text-signal">
                  STEP {item.step}
                </span>
                <h2 className="text-[18px] font-semibold text-ink">{item.title}</h2>
              </div>
              {"ctaTo" in item && item.ctaTo && (
                <Link
                  to={item.ctaTo}
                  className="shrink-0 rounded-lg border border-hairline px-3 py-1.5 text-[13px] font-medium text-ink transition-colors hover:border-muted"
                >
                  {item.ctaLabel} →
                </Link>
              )}
            </div>
            <p className="text-[14px] leading-[22px] text-muted">{item.body}</p>
          </li>
        ))}
      </ol>

      <section className="rounded-card border border-hairline bg-surface p-6 space-y-3">
        <h2 className="text-[16px] font-semibold text-ink">
          Quick Copy: Drop-In Python Snippet
        </h2>
        <pre className="overflow-x-auto rounded-lg bg-paper p-4 font-mono text-[12px] leading-[20px] text-ink">
{`from openai import OpenAI

client = OpenAI(
    base_url="${API_BASE_URL}/proxy/v1",
    api_key="YOUR_PROVIDER_API_KEY",
    default_headers={"X-Agent-ID": "support-bot"},
)

resp = client.chat.completions.create(
    model="gpt-4o",
    messages=[{"role": "user", "content": "Summarize ticket #4812"}],
)`}
        </pre>
      </section>
    </div>
  );
}
