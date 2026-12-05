import { Link } from "react-router-dom";
import { API_BASE_URL } from "@/lib/api";
import { toggleWorkbenchMode, useLiveTelemetry } from "@/lib/liveStore";

const STEPS = [
  {
    step: "01",
    title: "Observe an unprotected bleed",
    body: "Start with Guardrails off. On Monitor, launch the demo stream to watch five enterprise agents burn ~$2.35 per batch at raw gpt-4o rates with zero loop or budget protection.",
    ctaLabel: "Open Monitor",
    ctaTo: "/",
  },
  {
    step: "02",
    title: "Flip guardrails on",
    body: "Toggle Guardrails: On in the top bar. BurnBrake immediately arms per-agent budget caps, RPM rate limiters, automatic model downgrade to Flash-Lite or Mini, and the 5-in-5m semantic loop breaker.",
  },
  {
    step: "03",
    title: "Watch the counterfactual divergence",
    body: "Keep the stream running with Guardrails on. The Counterfactual Spend chart splits in real time as the dashed Unprotected Cost line climbs while Actual Billed stays flat.",
    ctaLabel: "View live chart",
    ctaTo: "/",
  },
  {
    step: "04",
    title: "Run the 3-step cost audit",
    body: "Visit Audit to inspect the live agent graph, semantic duplicate flags (>92% cosine similarity), and batched complexity scores, then open Report for the executive Cost Autopsy Report.",
    ctaLabel: "Go to Audit",
    ctaTo: "/audit",
  },
  {
    step: "05",
    title: "Connect your production agents",
    body: "Point any OpenAI SDK, LangChain, or CrewAI agent at BurnBrake's /proxy/v1 endpoint with your provider API key and X-Agent-ID header.",
    ctaLabel: "Read Docs",
    ctaTo: "/docs",
  },
] as const;

export default function TutorialPage() {
  const { workbenchEnabled, workbenchBusy } = useLiveTelemetry();

  return (
    <div className="animate-bb-fade-up mx-auto max-w-4xl space-y-12">
      <header className="space-y-3 border-b border-hairline pb-6">
        <p className="font-mono text-[12px] text-signal">
          Interactive walkthrough
        </p>
        <h1 className="text-[28px] font-semibold leading-[36px] tracking-[-0.02em] text-ink">
          How to use BurnBrake in 5 minutes
        </h1>
        <p className="text-[16px] leading-[24px] text-muted">
          Follow these five steps to see how BurnBrake stops runaway loops, downgrades
          overprovisioned frontier calls, and enforces per-agent spend caps in real time.
        </p>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-hairline bg-surface p-6">
        <div className="space-y-1">
          <p className="flex items-center gap-2 text-[14px] font-medium text-ink">
            <span
              aria-hidden
              className={`h-1.5 w-1.5 rounded-full ${
                workbenchEnabled ? "bg-ink" : "bg-signal"
              }`}
            />
            <span>
              Firewall state:{" "}
              <span className={workbenchEnabled ? "text-ink" : "text-signal"}>
                {workbenchEnabled ? "On (protected)" : "Off (unprotected)"}
              </span>
            </span>
          </p>
          <p className="text-[14px] leading-[20px] text-muted">
            Toggle guardrails live while walking through the steps
          </p>
        </div>
        <button
          type="button"
          disabled={workbenchBusy}
          onClick={() => void toggleWorkbenchMode()}
          className="rounded-lg bg-signal px-4 py-2 font-mono text-[12px] font-medium text-surface transition-colors hover:bg-signal/90 disabled:opacity-50"
        >
          Switch to {workbenchEnabled ? "Off" : "On"}
        </button>
      </div>

      <ol className="space-y-6">
        {STEPS.map((item) => (
          <li
            key={item.step}
            className="rounded-card border border-hairline bg-surface p-6 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="numeric rounded-md bg-paper px-2 py-1 font-mono text-[12px] font-medium text-signal">
                  {item.step}
                </span>
                <h2 className="text-[18px] font-medium leading-[24px] text-ink">
                  {item.title}
                </h2>
              </div>
              {"ctaTo" in item && item.ctaTo && (
                <Link
                  to={item.ctaTo}
                  className="shrink-0 rounded-lg border border-hairline px-3 py-2 text-[14px] font-medium text-ink transition-colors hover:border-muted"
                >
                  {item.ctaLabel}
                </Link>
              )}
            </div>
            <p className="text-[14px] leading-[22px] text-muted">{item.body}</p>
          </li>
        ))}
      </ol>

      <section className="rounded-card border border-hairline bg-surface p-6 space-y-4">
        <h2 className="text-[16px] font-medium text-ink">
          Drop-in Python snippet
        </h2>
        <pre className="overflow-x-auto rounded-lg border border-hairline bg-paper p-4 font-mono text-[12px] leading-[20px] text-ink">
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
