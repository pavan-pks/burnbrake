import { API_BASE_URL } from "@/lib/api";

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
    desc: "Get or set the global Workbench Guardrails switch ({ enabled: bool }). OFF bills raw frontier rates; ON enforces all active per-agent policies.",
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
  return (
    <div className="mx-auto max-w-4xl space-y-10">
      <header className="space-y-3 border-b border-hairline pb-6">
        <p className="font-mono text-[12px] uppercase tracking-wider text-signal">
          Developer Documentation
        </p>
        <h1 className="text-[28px] font-bold leading-[34px] tracking-[-0.02em] text-ink">
          Integrate BurnBrake With Any AI Agent
        </h1>
        <p className="text-[15px] leading-[22px] text-muted">
          Drop BurnBrake between your agents and LLM providers with a single{" "}
          <code className="font-mono text-ink">base_url</code> change. No SDK lock-in,
          and your provider API keys are never persisted to disk.
        </p>
      </header>

      <section className="space-y-4">
        <h2 className="text-[18px] font-semibold text-ink">
          1. SDK Integration (Python, TypeScript, LangChain)
        </h2>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-card border border-hairline bg-surface p-5 space-y-2">
            <h3 className="font-mono text-[13px] font-semibold text-ink">
              Python (OpenAI SDK)
            </h3>
            <pre className="overflow-x-auto rounded-lg bg-paper p-3 font-mono text-[12px] leading-[18px] text-ink">
{`from openai import OpenAI

client = OpenAI(
    base_url="${API_BASE_URL}/proxy/v1",
    api_key="sk-...",
    default_headers={
        "X-Agent-ID": "billing-agent",
        "X-Task-ID": "invoice-run-42",
    },
)`}
            </pre>
          </div>

          <div className="rounded-card border border-hairline bg-surface p-5 space-y-2">
            <h3 className="font-mono text-[13px] font-semibold text-ink">
              TypeScript / Node.js
            </h3>
            <pre className="overflow-x-auto rounded-lg bg-paper p-3 font-mono text-[12px] leading-[18px] text-ink">
{`import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${API_BASE_URL}/proxy/v1",
  apiKey: process.env.OPENAI_API_KEY,
  defaultHeaders: {
    "X-Agent-ID": "support-triage",
  },
});`}
            </pre>
          </div>
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-[18px] font-semibold text-ink">
          2. Request Headers &amp; HTTP 429 Enforcement
        </h2>
        <div className="overflow-x-auto rounded-card border border-hairline bg-surface">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-hairline text-[12px] text-muted">
                <th className="px-4 py-3 font-medium">Header</th>
                <th className="px-4 py-3 font-medium">Required</th>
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
                  Identifies the agent for per-agent budgets, RPM caps, and circuit breaking (default:{" "}
                  <code className="font-mono text-ink">default-agent</code>).
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-mono text-ink">X-Task-ID</td>
                <td className="px-4 py-3 text-muted">Optional</td>
                <td className="px-4 py-3 text-muted">
                  Tags a specific workflow or session run in call telemetry.
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-mono text-ink">X-Operator-Key</td>
                <td className="px-4 py-3 text-muted">If configured</td>
                <td className="px-4 py-3 text-muted">
                  Required on mutating policy/demo routes when{" "}
                  <code className="font-mono text-ink">OPERATOR_API_KEY</code> is set on the server.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-[18px] font-semibold text-ink">3. API Reference</h2>
        <div className="space-y-3">
          {ENDPOINTS.map((ep) => (
            <div
              key={ep.path}
              className="rounded-card border border-hairline bg-surface p-4 space-y-1.5"
            >
              <div className="flex flex-wrap items-center gap-2 font-mono text-[13px]">
                <span className="rounded bg-paper px-2 py-0.5 font-semibold text-signal">
                  {ep.method}
                </span>
                <span className="font-semibold text-ink">{ep.path}</span>
              </div>
              <p className="text-[13px] leading-[20px] text-muted">{ep.desc}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
