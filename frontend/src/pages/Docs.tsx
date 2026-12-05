import { useState } from "react";
import { API_BASE_URL } from "@/lib/api";

type SdkTab = "python" | "typescript" | "langchain" | "curl";

const ENDPOINTS = [
  {
    method: "POST",
    path: "/proxy/v1/chat/completions",
    desc: "OpenAI-compatible middleman proxy. Supports tools, tool_calls, temperature, response_format, and stream=True. Enforces kill switch, circuit breaker, budget cap, RPM limit, and auto-downgrade.",
  },
  {
    method: "GET",
    path: "/api/stream",
    desc: "Server-Sent Events (text/event-stream) broadcasting every call, block (429), downgrade, policy update, reset, and Workbench mode toggle in real time.",
  },
  {
    method: "GET / POST",
    path: "/api/workbench/mode",
    desc: "Get or set the global Workbench Guardrails switch ({ enabled: bool }). Off bills raw frontier rates; On enforces all active per-agent policies.",
  },
  {
    method: "GET",
    path: "/api/agents",
    desc: "Returns all monitored agents merged from llm_calls and agent_policies with live spend, calls, blocked_calls, budget_limit_usd, rate_limit_rpm, circuit_tripped, and auto_downgrade.",
  },
  {
    method: "PUT",
    path: "/api/policies/{agent_id}",
    desc: "Upserts { is_paused, budget_limit_usd, rate_limit_rpm, breaker_enabled, auto_downgrade }. Never clears an active circuit_tripped flag.",
  },
  {
    method: "POST",
    path: "/api/policies/{agent_id}/reset",
    desc: "Explicitly resets circuit_tripped, is_paused, and auto_downgrade to false for an agent.",
  },
  {
    method: "POST",
    path: "/api/audit",
    desc: "Runs the 3-node LangGraph cost audit (redundancy_detector -> model_router -> report_generator) for { agent_id, lookback_hours }.",
  },
  {
    method: "GET",
    path: "/api/analytics",
    desc: "Returns chronological counterfactual timeseries (cumulative_actual_usd vs cumulative_unprotected_usd), by_model rollup, and global summary.",
  },
] as const;

export default function DocsPage() {
  const [tab, setTab] = useState<SdkTab>("python");
  const [copied, setCopied] = useState(false);

  const snippets: Record<SdkTab, string> = {
    python: `from openai import OpenAI

client = OpenAI(
    base_url="${API_BASE_URL}/proxy/v1",
    api_key="YOUR_OPENAI_ANTHROPIC_OR_GEMINI_KEY",
    default_headers={
        "X-Agent-ID": "billing-agent",
        "X-Task-ID": "invoice-run-42",
    },
)

resp = client.chat.completions.create(
    model="gpt-4o",
    messages=[{"role": "user", "content": "Summarize invoice #4812"}],
)`,
    typescript: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${API_BASE_URL}/proxy/v1",
  apiKey: process.env.OPENAI_API_KEY,
  defaultHeaders: { "X-Agent-ID": "support-triage" },
});

const resp = await client.chat.completions.create({
  model: "gpt-4o",
  messages: [{ role: "user", content: "Classify ticket #901" }],
});`,
    langchain: `from langchain_openai import ChatOpenAI

llm = ChatOpenAI(
    model="gpt-4o",
    base_url="${API_BASE_URL}/proxy/v1",
    api_key="YOUR_PROVIDER_KEY",
    default_headers={"X-Agent-ID": "rag-indexer"},
)`,
    curl: `curl -X POST "${API_BASE_URL}/proxy/v1/chat/completions" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer YOUR_PROVIDER_KEY" \\
  -H "X-Agent-ID: custom-agent" \\
  -d '{"model":"gpt-4o","messages":[{"role":"user","content":"Hello"}]}'`,
  };

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(snippets[tab]);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* Clipboard unavailable. */
    }
  };

  return (
    <div className="animate-bb-fade-up mx-auto max-w-5xl space-y-10">
      <header className="space-y-2 border-b border-hairline pb-6">
        <h1 className="min-w-0 break-words text-[24px] font-semibold leading-[32px] tracking-[-0.02em] text-ink">
          SDK and API reference
        </h1>
        <p className="text-[15px] leading-[22px] text-muted">
          Route any agent through BurnBrake with one{" "}
          <code className="font-mono text-ink">base_url</code> change. Provider keys are
          forwarded in memory and never persisted to disk.
        </p>
      </header>

      <section aria-labelledby="sdk-ref-heading" className="rounded-card border border-hairline bg-surface p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="sdk-ref-heading" className="text-[18px] font-semibold text-ink">
            1. SDK quick start
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: "python", label: "Python" },
                { id: "typescript", label: "TypeScript" },
                { id: "langchain", label: "LangChain" },
                { id: "curl", label: "cURL" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTab(opt.id)}
                className={`min-h-[32px] rounded-lg border px-3 py-1 font-mono text-[12px] transition-colors ${
                  tab === opt.id
                    ? "border-ink bg-ink text-surface"
                    : "border-hairline bg-paper text-muted hover:text-ink"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => void onCopy()}
              className="font-mono text-[12px] text-signal hover:underline"
            >
              {copied ? "Copied" : "Copy code"}
            </button>
          </div>
          <pre className="overflow-x-auto rounded-lg border border-hairline bg-paper p-4 font-mono text-[12px] leading-[20px] text-ink">
            {snippets[tab]}
          </pre>
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-[18px] font-medium leading-[24px] text-ink">
          2. Request headers and enforcement
        </h2>
        <div className="overflow-x-auto rounded-card border border-hairline bg-surface">
          <table className="w-full text-left text-[14px] leading-[20px]">
            <thead>
              <tr className="border-b border-hairline text-[12px] text-muted">
                <th className="px-4 py-3 font-medium">Header</th>
                <th className="px-4 py-3 font-medium">Requirement</th>
                <th className="px-4 py-3 font-medium">Purpose</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              <tr>
                <td className="px-4 py-3 font-mono text-ink">Authorization</td>
                <td className="px-4 py-3 text-muted">Optional (BYOK)</td>
                <td className="px-4 py-3 text-muted">
                  Bearer key for OpenAI, Anthropic, or Gemini. Omit or pass{" "}
                  <code className="font-mono text-ink">demo</code> to use the sandbox.
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-mono text-ink">X-Agent-ID</td>
                <td className="px-4 py-3 text-muted">Recommended</td>
                <td className="px-4 py-3 text-muted">
                  Identifies the agent for budgets, RPM caps, and circuit breaking (default:{" "}
                  <code className="font-mono text-ink">default-agent</code>).
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-mono text-ink">X-Task-ID</td>
                <td className="px-4 py-3 text-muted">Optional</td>
                <td className="px-4 py-3 text-muted">
                  Tags a specific workflow or session run in call telemetry
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-mono text-ink">X-Operator-Key</td>
                <td className="px-4 py-3 text-muted">If configured</td>
                <td className="px-4 py-3 text-muted">
                  Required on mutating policy or demo routes when{" "}
                  <code className="font-mono text-ink">OPERATOR_API_KEY</code> is set.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-[18px] font-medium leading-[24px] text-ink">
          3. API reference
        </h2>
        <div className="space-y-3">
          {ENDPOINTS.map((ep) => (
            <div
              key={ep.path}
              className="rounded-card border border-hairline bg-surface p-5 space-y-2"
            >
              <div className="flex flex-wrap items-center gap-2 font-mono text-[14px]">
                <span className="rounded-md bg-paper px-2 py-0.5 text-[12px] font-medium text-signal">
                  {ep.method}
                </span>
                <span className="font-medium text-ink">{ep.path}</span>
              </div>
              <p className="text-[14px] leading-[20px] text-muted">{ep.desc}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
