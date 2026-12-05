import { useState } from "react";
import AgentControlStrip from "@/components/AgentControlStrip";
import ConnectAgentPanel from "@/components/ConnectAgentPanel";
import { saveAgentPolicy, type Agent } from "@/lib/api";
import { refreshDashboard, useLiveTelemetry } from "@/lib/liveStore";

export default function AgentsPage() {
  const { agents, workbenchEnabled } = useLiveTelemetry();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [budgetInput, setBudgetInput] = useState("1.00");
  const [rpmInput, setRpmInput] = useState("30");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startEdit = (agent: Agent) => {
    setEditingId(agent.agent_id);
    setBudgetInput(agent.budget_limit_usd.toFixed(2));
    setRpmInput(String(agent.rate_limit_rpm));
    setError(null);
  };

  const onSaveLimits = async (agent: Agent) => {
    setSaving(true);
    setError(null);
    try {
      await saveAgentPolicy(agent.agent_id, {
        is_paused: agent.is_paused,
        budget_limit_usd: Math.max(0.05, Number(budgetInput) || 1.0),
        rate_limit_rpm: Math.max(1, Number(rpmInput) || 30),
        breaker_enabled: agent.breaker_enabled,
        auto_downgrade: agent.auto_downgrade,
      });
      await refreshDashboard();
      setEditingId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save limits");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="animate-bb-fade-up space-y-12">
      <header className="space-y-2 border-b border-hairline pb-6">
        <h1 className="min-w-0 break-words text-[28px] font-semibold leading-[36px] tracking-[-0.02em] text-ink">
          Agents and budgets
        </h1>
        <p className="text-[16px] leading-[24px] text-muted">
          Register production agents, tune per-agent dollar caps and RPM limits, or pause
          runaway workloads immediately.
        </p>
      </header>

      <ConnectAgentPanel />

      <AgentControlStrip agents={agents} workbenchEnabled={workbenchEnabled} />

      {agents.length > 0 && (
        <section aria-labelledby="limits-editor-heading" className="space-y-4">
          <h2 id="limits-editor-heading" className="text-[18px] font-semibold text-ink">
            Edit caps and rate limits
          </h2>

          {error && (
            <p role="alert" className="text-[13px] font-medium text-signal">
              {error}
            </p>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {agents.map((agent) => {
              const isEditing = editingId === agent.agent_id;
              return (
                <div
                  key={agent.agent_id}
                  className="rounded-card border border-hairline bg-surface p-5 space-y-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[14px] font-medium text-ink">
                      {agent.agent_id}
                    </span>
                    {!isEditing && (
                      <button
                        type="button"
                        onClick={() => startEdit(agent)}
                        className="min-h-[28px] rounded-lg border border-hairline px-3 py-1 font-mono text-[12px] text-muted hover:border-muted hover:text-ink"
                      >
                        Edit limits
                      </button>
                    )}
                  </div>

                  {isEditing ? (
                    <div className="space-y-3">
                      <label className="block space-y-1 text-[12px] text-muted">
                        <span>Budget cap (USD)</span>
                        <input
                          type="number"
                          step="0.25"
                          min="0.05"
                          value={budgetInput}
                          onChange={(e) => setBudgetInput(e.target.value)}
                          className="numeric w-full rounded-lg border border-hairline bg-paper px-3 py-2 font-mono text-[13px] text-ink"
                        />
                      </label>
                      <label className="block space-y-1 text-[12px] text-muted">
                        <span>Rate limit (RPM)</span>
                        <input
                          type="number"
                          min="1"
                          value={rpmInput}
                          onChange={(e) => setRpmInput(e.target.value)}
                          className="numeric w-full rounded-lg border border-hairline bg-paper px-3 py-2 font-mono text-[13px] text-ink"
                        />
                      </label>
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void onSaveLimits(agent)}
                          className="min-h-[32px] rounded-lg bg-ink px-3 py-1.5 font-mono text-[12px] font-medium text-surface disabled:opacity-50"
                        >
                          {saving ? "Saving" : "Save"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="min-h-[32px] rounded-lg border border-hairline px-3 py-1.5 font-mono text-[12px] text-muted hover:text-ink"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <dl className="grid grid-cols-2 gap-3 font-mono text-[13px]">
                      <div>
                        <dt className="text-[12px] text-muted">Budget cap</dt>
                        <dd className="numeric mt-0.5 text-ink">
                          ${agent.budget_limit_usd.toFixed(2)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[12px] text-muted">Rate limit</dt>
                        <dd className="numeric mt-0.5 text-ink">
                          {agent.rate_limit_rpm} RPM
                        </dd>
                      </div>
                    </dl>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
