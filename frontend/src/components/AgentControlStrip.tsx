import { useState } from "react";
import { resetPolicy, saveAgentPolicy, type Agent } from "@/lib/api";
import { refreshDashboard } from "@/lib/liveStore";

type AgentControlStripProps = {
  agents: Agent[];
  workbenchEnabled: boolean;
};

export default function AgentControlStrip({
  agents,
  workbenchEnabled,
}: AgentControlStripProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  if (agents.length === 0) {
    return null;
  }

  const togglePause = async (agent: Agent) => {
    setBusyId(agent.agent_id);
    setActionError(null);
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
      setActionError(err instanceof Error ? err.message : "Failed to update pause state");
    } finally {
      setBusyId(null);
    }
  };

  const toggleDowngrade = async (agent: Agent) => {
    setBusyId(agent.agent_id);
    setActionError(null);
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
      setActionError(err instanceof Error ? err.message : "Failed to update auto-downgrade");
    } finally {
      setBusyId(null);
    }
  };

  const onResetBreaker = async (agent: Agent) => {
    setBusyId(agent.agent_id);
    setActionError(null);
    try {
      await resetPolicy(agent.agent_id);
      await refreshDashboard();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to reset circuit breaker");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section aria-labelledby="agent-controls-heading" className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2
          id="agent-controls-heading"
          className="text-[18px] font-semibold leading-[24px] text-ink"
        >
          Per-agent policies
        </h2>
        <span className="text-[14px] leading-[20px] text-muted">
          {workbenchEnabled
            ? "Enforced on every proxy request"
            : "Guardrails off — enable in header to enforce"}
        </span>
      </div>

      {actionError && (
        <p role="alert" className="text-[13px] font-medium text-signal">
          {actionError}
        </p>
      )}

      <div className="overflow-x-auto rounded-card border border-hairline bg-surface">
        <table className="w-full min-w-[680px] text-left text-[14px] leading-[20px]">
          <thead>
            <tr className="border-b border-hairline text-[12px] text-muted">
              <th className="px-4 py-3 font-medium">Agent</th>
              <th className="px-4 py-3 font-medium">Spend / cap</th>
              <th className="px-4 py-3 font-medium">Calls</th>
              <th className="px-4 py-3 font-medium">State</th>
              <th className="px-4 py-3 font-medium text-right">Controls</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {agents.map((agent) => {
              const busy = busyId === agent.agent_id;
              const trippedOrPaused = agent.is_paused || agent.circuit_tripped;
              const statusLabel = agent.is_paused
                ? "Paused"
                : agent.circuit_tripped
                  ? "Circuit tripped"
                  : "Armed";

              return (
                <tr
                  key={agent.agent_id}
                  className="transition-colors hover:bg-paper/60"
                >
                  <td className="px-4 py-3 font-mono font-medium text-ink">
                    {agent.agent_id}
                  </td>
                  <td className="numeric px-4 py-3 font-mono text-ink">
                    ${agent.spend_usd.toFixed(4)}{" "}
                    <span className="text-muted">
                      / ${agent.budget_limit_usd.toFixed(2)}
                    </span>
                  </td>
                  <td className="numeric px-4 py-3 font-mono text-ink">
                    {agent.calls}{" "}
                    <span className="text-muted">({agent.blocked_calls} blocked)</span>
                  </td>
                  <td className="px-4 py-3 font-mono text-[12px]">
                    <span
                      className={
                        trippedOrPaused ? "font-medium text-signal" : "text-muted"
                      }
                    >
                      {statusLabel}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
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
  );
}
