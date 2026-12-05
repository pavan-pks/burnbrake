const MODELS = [
  {
    role: "Demo & Audit Inference",
    model: "gemini/gemini-3.5-flash-lite",
    provider: "Google AI Studio (LiteLLM)",
    pricing: "$0.15 / 1M in · $0.60 / 1M out",
    notes: "Powers the sandbox proxy, batched complexity scorer, and Cost Autopsy Report.",
  },
  {
    role: "Semantic Loop Embeddings",
    model: "gemini-embedding-001 (768d)",
    provider: "Google GenAI + Neon pgvector",
    pricing: "HNSW cosine index (> 0.92)",
    notes: "Detects repeated agent queries within 5 minutes and trips the 5-in-5m breaker.",
  },
  {
    role: "BYOK Frontier Tier",
    model: "gpt-4o / claude-3-5-sonnet",
    provider: "Caller Authorization Key",
    pricing: "$2.50 / 1M in · $10.00 / 1M out (or live LiteLLM cost)",
    notes: "Used as the counterfactual baseline to measure unprotected spend.",
  },
  {
    role: "BYOK Auto-Downgrade Targets",
    model: "gpt-4o-mini / claude-3-5-haiku-latest",
    provider: "Provider-aware routing",
    pricing: "~94% cheaper than frontier",
    notes: "Automatically selected when auto_downgrade=true and Guardrails are ON.",
  },
] as const;

export default function AboutPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-10">
      <header className="space-y-3 border-b border-hairline pb-6">
        <p className="font-mono text-[12px] uppercase tracking-wider text-signal">
          Architecture &amp; Models
        </p>
        <h1 className="text-[28px] font-bold leading-[34px] tracking-[-0.02em] text-ink">
          Existing Tools Are the X-Ray. BurnBrake Is the Surgeon.
        </h1>
        <p className="text-[15px] leading-[22px] text-muted">
          Observability tools tell you what you spent after the invoice arrives. BurnBrake
          sits inline between your AI agents and LLM providers to diagnose waste and
          stop runaway spend before it hits your bill.
        </p>
      </header>

      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-card border border-hairline bg-surface p-5 space-y-2">
          <h2 className="text-[15px] font-semibold text-ink">
            1. Compounding Loop Trap
          </h2>
          <p className="text-[13px] leading-[20px] text-muted">
            A 30-step agent loop costs ~9x more than a 10-step loop because the agent
            re-reads its growing conversation history on every step. BurnBrake trips a
            circuit breaker after 3 identical calls in 5 minutes.
          </p>
        </div>

        <div className="rounded-card border border-hairline bg-surface p-5 space-y-2">
          <h2 className="text-[15px] font-semibold text-ink">
            2. Structural Prompt Bloat
          </h2>
          <p className="text-[13px] leading-[20px] text-muted">
            Production agents often send massive system prompts (&gt;15x larger than the
            output). BurnBrake flags bloat ratios where{" "}
            <code className="font-mono text-ink">tokens_in &gt; 2000</code> and{" "}
            <code className="font-mono text-ink">tokens_in &gt; 15 * tokens_out</code>.
          </p>
        </div>

        <div className="rounded-card border border-hairline bg-surface p-5 space-y-2">
          <h2 className="text-[15px] font-semibold text-ink">
            3. Overprovisioned Models
          </h2>
          <p className="text-[13px] leading-[20px] text-muted">
            Routing simple classification or formatting to frontier models wastes 90%+ of
            spend. BurnBrake batch-scores prompt complexity (1–10) and auto-downgrades
            trivial tasks.
          </p>
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-[18px] font-semibold text-ink">
          Models, Embeddings &amp; Pricing Table
        </h2>
        <div className="overflow-x-auto rounded-card border border-hairline bg-surface">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-hairline text-[12px] text-muted">
                <th className="px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 font-medium">Model</th>
                <th className="px-4 py-3 font-medium">Pricing / Index</th>
                <th className="px-4 py-3 font-medium">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {MODELS.map((row) => (
                <tr key={row.role}>
                  <td className="px-4 py-3 font-medium text-ink">{row.role}</td>
                  <td className="px-4 py-3 font-mono text-[12px] text-ink">
                    {row.model}
                  </td>
                  <td className="px-4 py-3 font-mono text-[12px] text-muted">
                    {row.pricing}
                  </td>
                  <td className="px-4 py-3 text-muted">{row.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
