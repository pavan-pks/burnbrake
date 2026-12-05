import { useState } from "react";
import { API_BASE_URL, saveAgentPolicy } from "@/lib/api";
import { refreshDashboard } from "@/lib/liveStore";

export default function ConnectAgentPanel() {
  const [agentId, setAgentId] = useState("prod-support-agent");
  const [budget, setBudget] = useState("5.00");
  const [rpm, setRpm] = useState("30");
  const [autoDowngrade, setAutoDowngrade] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const cleanId = agentId.trim() || "prod-support-agent";
  const snippet = `from openai import OpenAI

client = OpenAI(
    base_url="${API_BASE_URL}/proxy/v1",
    api_key="YOUR_OPENAI_ANTHROPIC_OR_GEMINI_KEY",
    default_headers={"X-Agent-ID": "${cleanId}"},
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
      setSavedNotice(`Armed "${cleanId}" with $${Number(budget || 5).toFixed(2)} cap & ${rpm} RPM.`);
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
          Register an agent&apos;s budget &amp; rate limit, then point its OpenAI/LangChain{" "}
          <code className="font-mono text-ink">base_url</code> at BurnBrake.
        </p>
      </div>

      <form onSubmit={onRegister} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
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

        <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-[13px] text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={autoDowngrade}
              onChange={(e) => setAutoDowngrade(e.target.checked)}
              className="h-4 w-4 accent-signal"
            />
            <span>Auto-downgrade trivial prompts (gpt-4o-mini / flash-lite)</span>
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
