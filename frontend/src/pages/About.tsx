const MODELS = [
  {
    role: "Demo and audit inference",
    model: "gemini/gemini-3.5-flash-lite",
    pricing: "$0.15 / 1M in · $0.60 / 1M out",
    notes: "Powers the sandbox proxy, batched complexity scorer, and Cost Autopsy Report",
  },
  {
    role: "Semantic loop embeddings",
    model: "gemini-embedding-001 (768d)",
    pricing: "HNSW cosine index (> 0.92)",
    notes: "Detects repeated agent queries within 5 minutes and trips the 5-in-5m breaker",
  },
  {
    role: "BYOK frontier tier",
    model: "gpt-4o / claude-3-5-sonnet",
    pricing: "$2.50 / 1M in · $10.00 / 1M out",
    notes: "Counterfactual baseline for unprotected spend (or live LiteLLM cost)",
  },
  {
    role: "BYOK downgrade targets",
    model: "gpt-4o-mini / claude-3-5-haiku-latest",
    pricing: "~94% lower vs frontier",
    notes: "Selected when auto_downgrade is enabled and Guardrails are on",
  },
] as const;

export default function AboutPage() {
  return (
    <div className="animate-bb-fade-up mx-auto max-w-4xl space-y-12">
      <header className="space-y-3 border-b border-hairline pb-6">
        <p className="font-mono text-[12px] text-signal">
          Architecture and models
        </p>
        <h1 className="text-[28px] font-semibold leading-[36px] tracking-[-0.02em] text-ink">
          Existing tools are the X-ray. BurnBrake is the surgeon.
        </h1>
        <p className="text-[16px] leading-[24px] text-muted">
          Observability tools tell you what you spent after the invoice arrives. BurnBrake
          sits inline between your AI agents and LLM providers to diagnose waste and
          stop runaway spend before it hits your bill.
        </p>
      </header>

      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-card border border-hairline bg-surface p-6 space-y-2">
          <h2 className="text-[16px] font-medium text-ink">
            1. Compounding loop trap
          </h2>
          <p className="text-[14px] leading-[20px] text-muted">
            A 30-step agent loop costs ~9x more than a 10-step loop because the agent
            re-reads its growing history on every step. BurnBrake trips a circuit
            breaker after 3 identical calls in 5 minutes.
          </p>
        </div>

        <div className="rounded-card border border-hairline bg-surface p-6 space-y-2">
          <h2 className="text-[16px] font-medium text-ink">
            2. Structural prompt bloat
          </h2>
          <p className="text-[14px] leading-[20px] text-muted">
            Production agents often send massive system prompts (&gt;15x larger than the
            output). BurnBrake flags bloat ratios where{" "}
            <code className="font-mono text-ink">tokens_in &gt; 2000</code> and{" "}
            <code className="font-mono text-ink">tokens_in &gt; 15 * tokens_out</code>.
          </p>
        </div>

        <div className="rounded-card border border-hairline bg-surface p-6 space-y-2">
          <h2 className="text-[16px] font-medium text-ink">
            3. Overprovisioned models
          </h2>
          <p className="text-[14px] leading-[20px] text-muted">
            Routing simple classification or formatting to frontier models wastes 90%+ of
            spend. BurnBrake batch-scores prompt complexity (1–10) and auto-downgrades
            trivial tasks.
          </p>
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-[18px] font-medium leading-[24px] text-ink">
          Models, embeddings, and pricing table
        </h2>
        <div className="overflow-x-auto rounded-card border border-hairline bg-surface">
          <table className="w-full text-left text-[14px] leading-[20px]">
            <thead>
              <tr className="border-b border-hairline text-[12px] text-muted">
                <th className="px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 font-medium">Model</th>
                <th className="px-4 py-3 font-medium">Pricing / index</th>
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
                  <td className="numeric px-4 py-3 font-mono text-[12px] text-muted">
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
