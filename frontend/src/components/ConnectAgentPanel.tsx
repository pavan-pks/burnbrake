import { useState } from "react";
import { API_BASE_URL, saveAgentPolicy } from "@/lib/api";
import { refreshDashboard } from "@/lib/liveStore";

const AGENT_MODELS = [
  { id: "gpt-4o", label: "OpenAI gpt-4o", downgradeTo: "gpt-4o-mini" },
  { id: "claude-3-5-sonnet-latest", label: "Anthropic Claude 3.5 Sonnet", downgradeTo: "claude-3-5-haiku-latest" },
  { id: "gemini-2.5-pro", label: "Google Gemini 2.5 Pro", downgradeTo: "gemini/gemini-3.5-flash-lite" },
  { id: "gpt-4o-mini", label: "OpenAI gpt-4o-mini", downgradeTo: "Already efficient tier" },
] as const;

export default function ConnectAgentPanel() {
  const [agentId, setAgentId] = useState("prod-support-agent");
  const [model, setModel] = useState<string>(AGENT_MODELS[0].id);
  const [budget, setBudget] = useState("5.00");
  const [rpm, setRpm] = useState("30");
  const [autoDowngrade, setAutoDowngrade] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const cleanId = agentId.trim() || "prod-support-agent";
  const selectedModelMeta = AGENT_MODELS.find((m) => m.id === model) ?? AGENT_MODELS[0];

  const snippet = `from openai import OpenAI

client = OpenAI(
    base_url="${API_BASE_URL}/proxy/v1",
    api_key="YOUR_PROVIDER_API_KEY",
    default_headers={"X-Agent-ID": "${cleanId}"},
)

resp = client.chat.completions.create(
    model="${model}",
    messages=[{"role": "user", "content": "Hello"}],
)`;

  const onRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setSavedNotice(null);
    try {
      await saveAgentPolicy(cleanId, {
        is_paused: false,
        budget_limit_usd: Math.max(0.05, Number(budget) || 5.0),
        rate_limit_rpm: Math.max(1, Number(rpm) || 30),
        breaker_enabled: true,
        auto_downgrade: autoDowngrade,
      });
      await refreshDashboard();
      setSavedNotice(
        `Armed "${cleanId}" (${model}) with $${Number(budget || 5).toFixed(2)} cap & ${rpm} RPM.`,
      );
    } catch {
      setSavedNotice("Could not reach backend to register policy.");
    } finally {
      setSaving(false);
    }
  };

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* Clipboard unavailable. */
    }
  };

  return (
    <section className="animate-bb-fade-up rounded-card border border-hairline bg-surface p-6 space-y-5">
      <div className="space-y-1">
        <p className="font-mono text-[11px] uppercase tracking-wider text-signal">
          Production SaaS Onboarding
        </p>
        <h2 className="text-[18px] font-semibold text-ink">
          Connect Your Company&apos;s AI Agents
        </h2>
        <p className="text-[13px] leading-[20px] text-muted">
          Choose your agent&apos;s model, set its budget &amp; rate limit, and point its
          OpenAI/LangChain <code className="font-mono text-ink">base_url</code> at BurnBrake.
        </p>
      </div>

      <form onSubmit={onRegister} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="space-y-1 text-[12px] text-muted">
          <span>Agent ID</span>
          <input
            type="text"
            value={agentId}
            onChange={(e) => setAgentId(e.target.value)}
            className="w-full rounded-lg border border-hairline bg-paper px-3 py-2 font-mono text-[13px] text-ink focus:outline-none"
          />
        </label>
        <label className="space-y-1 text-[12px] text-muted">
          <span>Primary Model</span>
          <select
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="w-full rounded-lg border border-hairline bg-paper px-3 py-2 font-mono text-[13px] text-ink focus:outline-none"
          >
            {AGENT_MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-[12px] text-muted">
          <span>Budget Cap (USD)</span>
          <input
            type="number"
            step="0.50"
            min="0.05"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
            className="w-full rounded-lg border border-hairline bg-paper px-3 py-2 font-mono text-[13px] text-ink focus:outline-none"
          />
        </label>
        <label className="space-y-1 text-[12px] text-muted">
          <span>Rate Limit (RPM)</span>
          <input
            type="number"
            min="1"
            value={rpm}
            onChange={(e) => setRpm(e.target.value)}
            className="w-full rounded-lg border border-hairline bg-paper px-3 py-2 font-mono text-[13px] text-ink focus:outline-none"
          />
        </label>

        <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-[13px] text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={autoDowngrade}
              onChange={(e) => setAutoDowngrade(e.target.checked)}
              className="h-4 w-4 accent-signal"
            />
            <span>
              Auto-downgrade trivial prompts (→{" "}
              <code className="font-mono text-[12px] text-muted">
                {selectedModelMeta.downgradeTo}
              </code>
              )
            </span>
          </label>

          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-ink px-4 py-2 text-[13px] font-medium text-surface transition-colors hover:opacity-90 disabled:opacity-50"
          >
            {saving ? "Arming..." : "Register & Arm Agent"}
          </button>
        </div>
      </form>

      {savedNotice && (
        <p className="font-mono text-[12px] text-emerald-600 dark:text-emerald-400">
          {savedNotice}
        </p>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[11px] text-muted">
            Drop-in SDK Snippet (keys stay on your side, never stored)
          </span>
          <button
            type="button"
            onClick={() => void onCopy()}
            className="font-mono text-[11px] text-signal hover:underline"
          >
            {copied ? "Copied!" : "Copy snippet"}
          </button>
        </div>
        <pre className="overflow-x-auto rounded-lg border border-hairline bg-paper p-3 font-mono text-[12px] leading-[18px] text-ink">
          {snippet}
        </pre>
      </div>
    </section>
  );
}
