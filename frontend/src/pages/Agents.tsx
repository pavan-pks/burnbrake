import { useEffect, useState } from "react";
import ConnectAgentPanel from "@/components/ConnectAgentPanel";
import VirtualKeysPanel from "@/components/VirtualKeysPanel";
import {
  getProjections,
  resetPolicy,
  saveAgentPolicy,
  type Agent,
  type SpendProjection,
} from "@/lib/api";
import { refreshDashboard, useLiveTelemetry } from "@/lib/liveStore";

export default function AgentsPage() {
  const { agents, workbenchEnabled } = useLiveTelemetry();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [budgetInput, setBudgetInput] = useState("1.00");
  const [rpmInput, setRpmInput] = useState("30");
  const [purposeInput, setPurposeInput] = useState("");
  const [projByAgent, setProjByAgent] = useState<Record<string, SpendProjection>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getProjections()
      .then((res) => {
        if (res) setProjByAgent(res.by_agent);
      })
      .catch(() => {});
  }, [agents.length]);

  const startEdit = (agent: Agent) => {
    setEditingId(agent.agent_id);
    setBudgetInput(agent.budget_limit_usd.toFixed(2));
    setRpmInput(String(agent.rate_limit_rpm));
    setPurposeInput(agent.allowed_purpose ?? "");
    setError(null);
  };

  const onSaveLimits = async (agent: Agent) => {
    setBusyId(agent.agent_id);
    setError(null);
    try {
      await saveAgentPolicy(agent.agent_id, {
        is_paused: agent.is_paused,
        budget_limit_usd: Math.max(0.05, Number(budgetInput) || 1.0),
        rate_limit_rpm: Math.max(1, Number(rpmInput) || 30),
        breaker_enabled: agent.breaker_enabled,
        auto_downgrade: agent.auto_downgrade,
        allowed_purpose: purposeInput.trim(),
      });
      await refreshDashboard();
      setEditingId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save limits");
    } finally {
      setBusyId(null);
    }
  };

  const togglePause = async (agent: Agent) => {
    setBusyId(agent.agent_id);
    setError(null);
    try {
      await saveAgentPolicy(agent.agent_id, {
        is_paused: !agent.is_paused,
        budget_limit_usd: agent.budget_limit_usd,
        rate_limit_rpm: agent.rate_limit_rpm,
        breaker_enabled: agent.breaker_enabled,
        auto_downgrade: agent.auto_downgrade,
      });
      await refreshDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update pause state");
    } finally {
      setBusyId(null);
    }
  };

  const toggleDowngrade = async (agent: Agent) => {
    setBusyId(agent.agent_id);
    setError(null);
    try {
      await saveAgentPolicy(agent.agent_id, {
        is_paused: agent.is_paused,
        budget_limit_usd: agent.budget_limit_usd,
        rate_limit_rpm: agent.rate_limit_rpm,
        breaker_enabled: agent.breaker_enabled,
        auto_downgrade: !agent.auto_downgrade,
      });
      await refreshDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update auto-downgrade");
    } finally {
      setBusyId(null);
    }
  };

  const onResetBreaker = async (agent: Agent) => {
    setBusyId(agent.agent_id);
    setError(null);
    try {
      await resetPolicy(agent.agent_id);
      await refreshDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset breaker");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="animate-bb-fade-up space-y-10">
      <header className="space-y-2 border-b border-hairline pb-6">
        <h1 className="min-w-0 break-words text-[24px] font-semibold leading-[32px] tracking-[-0.02em] text-ink">
          Agents and budgets
        </h1>
        <p className="text-[15px] leading-[22px] text-muted">
          Register production agents, edit per-agent caps and RPM limits inline, or
          pause runaway workloads.
        </p>
      </header>

      <ConnectAgentPanel />

      <VirtualKeysPanel agents={agents} />

      {agents.length > 0 && (
        <section aria-labelledby="policy-matrix-heading" className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="policy-matrix-heading" className="text-[18px] font-semibold text-ink">
              Registered agent policies
            </h2>
            <span className="font-mono text-[12px] text-muted">
              {workbenchEnabled
                ? "Enforced live on /proxy/v1"
                : "Guardrails off: enable in header to enforce"}
            </span>
          </div>

          {error && (
            <p role="alert" className="text-[13px] font-medium text-signal">
              {error}
            </p>
          )}

          <div className="overflow-x-auto rounded-card border border-hairline bg-surface">
            <table className="w-full min-w-[780px] text-left text-[13px] leading-[20px]">
              <thead>
                <tr className="border-b border-hairline text-[12px] text-muted">
                  <th className="px-4 py-3 font-medium">Agent</th>
                  <th className="px-4 py-3 font-medium">Spend / Cap</th>
                  <th className="px-4 py-3 font-medium">Projected 24h</th>
                  <th className="px-4 py-3 font-medium">Allowed purpose</th>
                  <th className="px-4 py-3 font-medium">RPM limit</th>
                  <th className="px-4 py-3 font-medium">Calls</th>
                  <th className="px-4 py-3 font-medium">State</th>
                  <th className="px-4 py-3 font-medium text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {agents.map((agent) => {
                  const busy = busyId === agent.agent_id;
                  const isEditing = editingId === agent.agent_id;
                  const trippedOrPaused = agent.is_paused || agent.circuit_tripped;
                  const activeEnforced = workbenchEnabled && trippedOrPaused;
                  const statusLabel = !workbenchEnabled
                    ? agent.is_paused
                      ? "Bypassed (paused)"
                      : agent.circuit_tripped
                        ? "Bypassed (tripped)"
                        : "Bypassed"
                    : agent.is_paused
                      ? "Paused"
                      : agent.circuit_tripped
                        ? "Circuit tripped"
                        : "Armed";

                  return (
                    <tr key={agent.agent_id} className="transition-colors hover:bg-paper/60">
                      <td className="px-4 py-3 font-mono font-medium text-ink">
                        {agent.agent_id}
                      </td>
                      <td className="numeric px-4 py-3 font-mono text-ink">
                        {isEditing ? (
                          <input
                            type="number"
                            step="0.25"
                            min="0.05"
                            aria-label={`Budget cap for ${agent.agent_id}`}
                            value={budgetInput}
                            onChange={(e) => setBudgetInput(e.target.value)}
                            className="w-24 rounded-md border border-hairline bg-paper px-2 py-1 text-[12px] text-ink"
                          />
                        ) : (
                          <>
                            ${agent.spend_usd.toFixed(4)}{" "}
                            <span className="text-muted">
                              / ${agent.budget_limit_usd.toFixed(2)}
                            </span>
                          </>
                        )}
                      </td>
                      <td className="numeric px-4 py-3 font-mono text-[12px] text-muted">
                        {projByAgent[agent.agent_id]
                          ? `$${projByAgent[agent.agent_id].projected_24h_usd.toFixed(2)}${
                              projByAgent[agent.agent_id].hours_to_cap_exhaustion !== null
                                ? ` (${projByAgent[agent.agent_id].hours_to_cap_exhaustion?.toFixed(1)}h)`
                                : ""
                            }`
                          : "—"}
                      </td>
                      <td className="max-w-[200px] px-4 py-3 text-[12px] text-muted">
                        {isEditing ? (
                          <input
                            type="text"
                            aria-label={`Allowed purpose for ${agent.agent_id}`}
                            placeholder="Any purpose"
                            value={purposeInput}
                            onChange={(e) => setPurposeInput(e.target.value)}
                            className="w-44 rounded-md border border-hairline bg-paper px-2 py-1 text-[12px] text-ink"
                          />
                        ) : (
                          <span className="block truncate" title={agent.allowed_purpose || "Unrestricted"}>
                            {agent.allowed_purpose || "Unrestricted"}
                          </span>
                        )}
                      </td>
                      <td className="numeric px-4 py-3 font-mono text-ink">
                        {isEditing ? (
                          <input
                            type="number"
                            min="1"
                            aria-label={`RPM limit for ${agent.agent_id}`}
                            value={rpmInput}
                            onChange={(e) => setRpmInput(e.target.value)}
                            className="w-20 rounded-md border border-hairline bg-paper px-2 py-1 text-[12px] text-ink"
                          />
                        ) : (
                          `${agent.rate_limit_rpm} RPM`
                        )}
                      </td>
                      <td className="numeric px-4 py-3 font-mono text-ink">
                        {agent.calls}{" "}
                        <span className="text-muted">({agent.blocked_calls} blocked)</span>
                      </td>
                      <td className="px-4 py-3 text-[12px]">
                        <span
                          className={
                            activeEnforced ? "font-medium text-signal" : "text-muted"
                          }
                        >
                          {statusLabel}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-2">
                          {isEditing ? (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void onSaveLimits(agent)}
                                className="min-h-[28px] rounded-lg bg-ink px-3 py-1 font-mono text-[12px] font-medium text-surface disabled:opacity-40"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="min-h-[28px] rounded-lg border border-hairline px-3 py-1 font-mono text-[12px] text-muted hover:text-ink"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => startEdit(agent)}
                              className="min-h-[28px] rounded-lg border border-hairline px-3 py-1 font-mono text-[12px] text-muted hover:border-muted hover:text-ink"
                            >
                              Edit limits
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            aria-label={`Toggle auto-downgrade for ${agent.agent_id}`}
                            aria-pressed={agent.auto_downgrade}
                            onClick={() => void toggleDowngrade(agent)}
                            className={`min-h-[28px] rounded-lg border px-3 py-1 font-mono text-[12px] transition-colors disabled:opacity-40 ${
                              agent.auto_downgrade
                                ? "border-ink bg-ink text-surface"
                                : "border-hairline text-muted hover:border-muted hover:text-ink"
                            }`}
                          >
                            Downgrade: {agent.auto_downgrade ? "On" : "Off"}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            aria-label={`${agent.is_paused ? "Resume" : "Pause"} ${agent.agent_id}`}
                            aria-pressed={agent.is_paused}
                            onClick={() => void togglePause(agent)}
                            className={`min-h-[28px] rounded-lg border px-3 py-1 font-mono text-[12px] transition-colors disabled:opacity-40 ${
                              agent.is_paused
                                ? "border-signal text-signal hover:bg-signal/10"
                                : "border-hairline text-muted hover:border-muted hover:text-ink"
                            }`}
                          >
                            {agent.is_paused ? "Resume" : "Pause"}
                          </button>
                          {agent.circuit_tripped && (
                            <button
                              type="button"
                              disabled={busy}
                              aria-label={`Reset circuit breaker for ${agent.agent_id}`}
                              onClick={() => void onResetBreaker(agent)}
                              className="min-h-[28px] rounded-lg border border-signal px-3 py-1 font-mono text-[12px] text-signal transition-colors hover:bg-signal/10 disabled:opacity-40"
                            >
                              Reset breaker
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
