import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useChartTheme } from "@/lib/chartTheme";

const LOOP_DATA = [
  { steps: "BurnBrake (3 steps)", relativeCost: 0.11, highlight: true },
  { steps: "10-step loop", relativeCost: 1.0, highlight: false },
  { steps: "20-step loop", relativeCost: 3.8, highlight: false },
  { steps: "30-step loop", relativeCost: 8.5, highlight: false },
] as const;

const MODELS = [
  {
    role: "Demo & audit inference",
    model: "gemini/gemini-3.5-flash-lite",
    pricing: "$0.15 / 1M in · $0.60 / 1M out",
    when: "Sandbox proxy, batched complexity scorer, Cost Autopsy Report",
    savings: "Baseline efficiency tier (~94% lower than frontier)",
  },
  {
    role: "Semantic loop embeddings",
    model: "gemini-embedding-001 (768d)",
    pricing: "Neon pgvector HNSW index",
    when: "Background task after every proxied call",
    savings: "Detects cosine similarity > 0.92 and trips breaker at >=3 repeats",
  },
  {
    role: "BYOK frontier tier",
    model: "gpt-4o / claude-3-5-sonnet",
    pricing: "$2.50 / 1M in · $10.00 / 1M out",
    when: "Complex reasoning tasks (complexity score >= 4)",
    savings: "Tracked against live LiteLLM completion_cost when available",
  },
  {
    role: "BYOK downgrade targets",
    model: "gpt-4o-mini / claude-3-5-haiku-latest",
    pricing: "~$0.15–$0.25 / 1M in",
    when: "Auto-selected when auto_downgrade=true and Guardrails On",
    savings: "Cuts trivial classification/summary bills by ~90%+",
  },
] as const;

export default function AboutPage() {
  const theme = useChartTheme();
  const [agentsCount, setAgentsCount] = useState(10);
  const [callsPerDay, setCallsPerDay] = useState(500);

  // Uses the repo's fixed price table: 35k in + 500 out per call
  // Unprotected gpt-4o: (35k*2.5 + 500*10)/1M = $0.0925/call
  // BurnBrake enforced (mix of 80% downgraded + 10% blocked loops + 10% frontier): ~$0.0145/call
  const monthlyEstimate = useMemo(() => {
    const monthlyCalls = agentsCount * callsPerDay * 30;
    const unprotectedMonthly = monthlyCalls * 0.0925;
    const protectedMonthly = monthlyCalls * 0.0145;
    const netSaved = Math.max(0, unprotectedMonthly - protectedMonthly);
    return {
      monthlyCalls,
      unprotectedMonthly,
      protectedMonthly,
      netSaved,
    };
  }, [agentsCount, callsPerDay]);

  return (
    <div className="animate-bb-fade-up mx-auto max-w-5xl space-y-12">
      <header className="space-y-3 border-b border-hairline pb-6">
        <h1 className="min-w-0 break-words text-[28px] font-semibold leading-[36px] tracking-[-0.02em] text-ink">
          Existing tools are the X-ray. BurnBrake is the surgeon.
        </h1>
        <p className="text-[16px] leading-[24px] text-muted">
          Observability tools tell you what you spent after the monthly invoice arrives.
          BurnBrake sits inline between your AI agents and LLM providers to stop runaway
          spend before it ever bills.
        </p>
      </header>

      {/* X-Ray vs Surgeon Visual Comparison */}
      <section aria-labelledby="comparison-heading" className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <h2 id="comparison-heading" className="sr-only">
          Passive observability versus active circuit breaking
        </h2>
        <div className="rounded-card border border-hairline bg-surface p-6 space-y-3">
          <p className="font-mono text-[12px] text-muted">Passive observability (X-ray)</p>
          <h3 className="text-[18px] font-semibold text-ink">
            Logs spend after the damage is done
          </h3>
          <ul className="space-y-2 text-[14px] leading-[20px] text-muted">
            <li>• Shows charts hours or days after a stuck loop burned $10k</li>
            <li>• Cannot pause an agent or reject HTTP requests mid-flight</li>
            <li>• Sends every trivial prompt to expensive frontier models</li>
          </ul>
        </div>

        <div className="rounded-card border border-signal/50 bg-surface p-6 space-y-3">
          <p className="font-mono text-[12px] font-medium text-signal">
            BurnBrake firewall (Surgeon)
          </p>
          <h3 className="text-[18px] font-semibold text-ink">
            Stops loops and overspend in ~14 ms
          </h3>
          <ul className="space-y-2 text-[14px] leading-[20px] text-ink">
            <li>• Trips an automatic circuit breaker after 3 similar calls in 5 min</li>
            <li>• Reserves budget caps &amp; RPM limits before dispatching to LLMs</li>
            <li>• Auto-downgrades trivial prompts to Flash-Lite / Mini / Haiku</li>
          </ul>
        </div>
      </section>

      {/* Visual Compounding Loop Trap Chart */}
      <section aria-labelledby="loop-trap-heading" className="rounded-card border border-hairline bg-surface p-6 space-y-6">
        <div className="space-y-1">
          <h2 id="loop-trap-heading" className="text-[18px] font-semibold text-ink">
            Why a 30-step agent loop costs ~9x more than a 10-step loop
          </h2>
          <p className="text-[14px] leading-[20px] text-muted">
            Agents re-send their growing conversation history on every step, so total tokens
            scale quadratically (1 + 2 + … + N). Stopping a stuck loop at step 3 prevents
            98%+ of the compounding bill.
          </p>
        </div>

        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={[...LOOP_DATA]} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke={theme.hairline} />
              <XAxis
                dataKey="steps"
                axisLine={false}
                tickLine={false}
                tick={theme.axis}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                tick={theme.axis}
                tickFormatter={(v) => `${v}x`}
              />
              <Tooltip
                cursor={{ fill: theme.hairline, opacity: 0.25 }}
                contentStyle={theme.tooltip.contentStyle}
                labelStyle={theme.tooltip.labelStyle}
                itemStyle={theme.tooltip.itemStyle}
                formatter={(value) => [`${Number(value).toFixed(2)}x relative cost`, "Cost"]}
              />
              <Bar dataKey="relativeCost" radius={[6, 6, 0, 0]} maxBarSize={56}>
                {LOOP_DATA.map((entry) => (
                  <Cell
                    key={entry.steps}
                    fill={entry.highlight ? theme.signal : theme.ink}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Interactive 30-Day Enterprise Savings Estimator */}
      <section aria-labelledby="calc-heading" className="rounded-card border border-hairline bg-surface p-6 space-y-6">
        <div className="space-y-1">
          <h2 id="calc-heading" className="text-[18px] font-semibold text-ink">
            Projected 30-day enterprise savings estimator
          </h2>
          <p className="text-[13px] text-muted">
            Estimated using BurnBrake&apos;s fixed price table ($2.50/$10.00 frontier vs.
            $0.15/$0.60 efficiency tier at 35k input + 500 output tokens per call).
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <label className="space-y-2 text-[13px] text-muted">
            <div className="flex justify-between font-mono">
              <span>Agents in fleet</span>
              <span className="numeric font-semibold text-ink">{agentsCount} agents</span>
            </div>
            <input
              type="range"
              min={1}
              max={50}
              value={agentsCount}
              onChange={(e) => setAgentsCount(Number(e.target.value))}
              className="w-full accent-signal"
            />
          </label>

          <label className="space-y-2 text-[13px] text-muted">
            <div className="flex justify-between font-mono">
              <span>Calls per agent / day</span>
              <span className="numeric font-semibold text-ink">{callsPerDay} calls</span>
            </div>
            <input
              type="range"
              min={50}
              max={2000}
              step={50}
              value={callsPerDay}
              onChange={(e) => setCallsPerDay(Number(e.target.value))}
              className="w-full accent-signal"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 gap-4 rounded-lg border border-hairline bg-paper p-4 font-mono sm:grid-cols-3">
          <div>
            <p className="text-[12px] text-muted">Unprotected monthly</p>
            <p className="numeric mt-1 text-[20px] font-semibold text-ink">
              ${Math.round(monthlyEstimate.unprotectedMonthly).toLocaleString()}
            </p>
          </div>
          <div>
            <p className="text-[12px] text-muted">With BurnBrake</p>
            <p className="numeric mt-1 text-[20px] font-semibold text-ink">
              ${Math.round(monthlyEstimate.protectedMonthly).toLocaleString()}
            </p>
          </div>
          <div>
            <p className="text-[12px] text-muted">Estimated monthly saved</p>
            <p className="numeric mt-1 text-[20px] font-semibold text-signal">
              ${Math.round(monthlyEstimate.netSaved).toLocaleString()} / mo
            </p>
          </div>
        </div>
      </section>

      {/* Detailed Model Cards */}
      <section aria-labelledby="models-heading" className="space-y-4">
        <h2 id="models-heading" className="text-[18px] font-semibold leading-[24px] text-ink">
          Models, embeddings, and routing architecture
        </h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {MODELS.map((row) => (
            <div
              key={row.role}
              className="rounded-card border border-hairline bg-surface p-5 space-y-2"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-[15px] font-medium text-ink">{row.role}</h3>
                <span className="numeric font-mono text-[12px] text-signal">
                  {row.pricing}
                </span>
              </div>
              <p className="font-mono text-[13px] font-medium text-ink">{row.model}</p>
              <p className="text-[13px] leading-[18px] text-muted">{row.when}</p>
              <p className="text-[13px] leading-[18px] text-ink">{row.savings}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
