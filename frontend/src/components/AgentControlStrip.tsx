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

  if (agents.length === 0) {
    return null;
  }

  const togglePause = async (agent: Agent) => {
    setBusyId(agent.agent_id);
    try {
      await saveAgentPolicy(agent.agent_id, {
        is_paused: !agent.is_paused,
        budget_limit_usd: agent.budget_limit_usd,
        rate_limit_rpm: agent.rate_limit_rpm,
        breaker_enabled: agent.breaker_enabled,
        auto_downgrade: agent.auto_downgrade,
      });
      await refreshDashboard();
    } finally {
      setBusyId(null);
    }
  };

  const toggleDowngrade = async (agent: Agent) => {
    setBusyId(agent.agent_id);
    try {
      await saveAgentPolicy(agent.agent_id, {
        is_paused: agent.is_paused,
        budget_limit_usd: agent.budget_limit_usd,
        rate_limit_rpm: agent.rate_limit_rpm,
        breaker_enabled: agent.breaker_enabled,
        auto_downgrade: !agent.auto_downgrade,
      });
      await refreshDashboard();
    } finally {
      setBusyId(null);
    }
  };

  const onResetBreaker = async (agent: Agent) => {
    setBusyId(agent.agent_id);
    try {
      await resetPolicy(agent.agent_id);
      await refreshDashboard();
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
          Per-Agent Firewall Policies
        </h2>
        <span className="text-[12px] text-muted">
          {workbenchEnabled
            ? "Policies enforced live on every proxy request"
            : "Guardrails OFF — turn ON in header to enforce"}
        </span>
      </div>

      <div className="overflow-x-auto rounded-card border border-hairline bg-surface">
        <table className="w-full min-w-[680px] text-left text-[13px]">
          <thead>
            <tr className="border-b border-hairline text-[12px] text-muted">
              <th className="px-4 py-3 font-medium">Agent ID</th>
              <th className="px-4 py-3 font-medium">Spend / Cap</th>
              <th className="px-4 py-3 font-medium">Calls (Blocked)</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium text-right">Live Controls</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {agents.map((agent) => {
              const busy = busyId === agent.agent_id;
              const statusLabel = agent.is_paused
                ? "PAUSED"
                : agent.circuit_tripped
                  ? "CIRCUIT TRIPPED"
                  : "ACTIVE";
              const statusClass =
                agent.is_paused || agent.circuit_tripped
                  ? "text-rose-600 dark:text-rose-400"
                  : "text-emerald-600 dark:text-emerald-400";

              return (
                <tr key={agent.agent_id} className="hover:bg-paper/60">
                  <td className="px-4 py-3 font-mono font-medium text-ink">
                    {agent.agent_id}
                  </td>
                  <td className="px-4 py-3 font-mono text-ink">
                    ${agent.spend_usd.toFixed(4)}{" "}
                    <span className="text-muted">
                      / ${agent.budget_limit_usd.toFixed(2)}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono text-ink">
                    {agent.calls}{" "}
                    <span className="text-muted">({agent.blocked_calls} blocked)</span>
                  </td>
                  <td className={`px-4 py-3 font-mono text-[12px] font-semibold ${statusClass}`}>
                    {statusLabel}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void toggleDowngrade(agent)}
                        className={`rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors disabled:opacity-40 ${
                          agent.auto_downgrade
                            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                            : "border-hairline text-muted hover:text-ink"
                        }`}
                      >
                        Downgrade: {agent.auto_downgrade ? "ON" : "OFF"}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void togglePause(agent)}
                        className={`rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors disabled:opacity-40 ${
                          agent.is_paused
                            ? "border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400"
                            : "border-hairline text-muted hover:text-ink"
                        }`}
                      >
                        {agent.is_paused ? "Resume" : "Kill Switch"}
                      </button>
                      {agent.circuit_tripped && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void onResetBreaker(agent)}
                          className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 font-mono text-[11px] text-amber-600 transition-colors hover:bg-amber-500/20 disabled:opacity-40 dark:text-amber-400"
                        >
                          Reset Breaker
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
