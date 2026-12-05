import { Link } from "react-router-dom";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AgentBudgetChart from "@/components/AgentBudgetChart";
import AgentGraph from "@/components/AgentGraph";
import AutopsyRouterChart from "@/components/AutopsyRouterChart";
import ModelSpendChart from "@/components/ModelSpendChart";
import NodeInspector from "@/components/NodeInspector";
import WasteChart from "@/components/WasteChart";
import { IconAlert, IconArrowRight, IconBolt, IconX } from "@/components/icons";
import {
  getAgents,
  resetPolicy,
  runAudit,
  type Agent,
  type AgentPolicyDraft,
  type AuditResult,
} from "@/lib/api";
import { useLiveTelemetry } from "@/lib/liveStore";

const POLL_MS = 5_000;

type AgentsState =
  | { kind: "loading" }
  | { kind: "ready"; agents: Agent[] }
  | { kind: "error"; message: string };

type AutopsyState =
  | { kind: "idle" }
  | { kind: "running"; agentId: string }
  | { kind: "ready"; agentId: string; result: AuditResult | null; message?: string };

function usd(value: number): string {
  return `$${value.toFixed(4)}`;
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export default function AuditPage() {
  const { analytics } = useLiveTelemetry();
  const [agentsState, setAgentsState] = useState<AgentsState>({ kind: "loading" });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [autopsy, setAutopsy] = useState<AutopsyState>({ kind: "idle" });
  const [registering, setRegistering] = useState(false);
  const [registerValue, setRegisterValue] = useState("");
  const registerRef = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const agents = await getAgents();
      if (!mounted.current) return;
      setAgentsState({ kind: "ready", agents });
      setSelectedId((current) => {
        if (!current) return null;
        return agents.some((a) => a.agent_id === current) ? current : null;
      });
    } catch (error) {
      if (!mounted.current) return;
      setAgentsState((current) =>
        current.kind === "ready"
          ? current
          : {
              kind: "error",
              message: error instanceof Error ? error.message : "Agents unavailable",
            },
      );
    }
  }, []);

  useEffect(() => {
    void load();
    const interval = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(interval);
  }, [load]);

  const agents = useMemo(
    () => (agentsState.kind === "ready" ? agentsState.agents : []),
    [agentsState],
  );
  const selected = useMemo(
    () => agents.find((agent) => agent.agent_id === selectedId) ?? null,
    [agents, selectedId],
  );

  const defaultAutopsyTarget = useMemo(() => {
    if (selected) return selected.agent_id;
    if (agents.length === 0) return null;
    return [...agents].sort((a, b) => b.spend_usd - a.spend_usd)[0].agent_id;
  }, [agents, selected]);

  const fleetSpend = useMemo(
    () => agents.reduce((sum, agent) => sum + agent.spend_usd, 0),
    [agents],
  );
  const fleetBlocked = useMemo(
    () => agents.reduce((sum, agent) => sum + agent.blocked_calls, 0),
    [agents],
  );
  const trippedCount = useMemo(
    () => agents.filter((agent) => agent.circuit_tripped).length,
    [agents],
  );

  const flaggedWaste =
    autopsy.kind === "ready" && autopsy.result
      ? autopsy.result.redundancy_output.total_waste_usd +
        autopsy.result.router_output.total_overspend_usd
      : 0;

  const onSaved = useCallback((agentId: string, draft: AgentPolicyDraft) => {
    setAgentsState((current) => {
      if (current.kind !== "ready") return current;
      return {
        kind: "ready",
        agents: current.agents.map((agent) =>
          agent.agent_id === agentId ? { ...agent, ...draft } : agent,
        ),
      };
    });
  }, []);

  const onReset = useCallback(async () => {
    if (!selected) return;
    await resetPolicy(selected.agent_id);
    setAgentsState((current) => {
      if (current.kind !== "ready") return current;
      return {
        kind: "ready",
        agents: current.agents.map((agent) =>
          agent.agent_id === selected.agent_id
            ? { ...agent, auto_downgrade: false, breaker_enabled: false, circuit_tripped: false }
            : agent,
        ),
      };
    });
  }, [selected]);

  const onRunAutopsy = useCallback(async (agentId: string) => {
    setAutopsy({ kind: "running", agentId });
    try {
      const result = await runAudit(agentId, 24);
      if (mounted.current) setAutopsy({ kind: "ready", agentId, result });
    } catch (error) {
      if (mounted.current) {
        setAutopsy({
          kind: "ready",
          agentId,
          result: null,
          message: error instanceof Error ? error.message : "Autopsy failed",
        });
      }
    }
  }, []);

  const onRegister = () => {
    setRegistering(true);
    setRegisterValue("");
    setTimeout(() => registerRef.current?.focus(), 0);
  };

  const submitRegister = () => {
    const agentId = slugify(registerValue);
    if (!agentId) return;

    setAgentsState((current) => {
      const existing = current.kind === "ready" ? current.agents : [];
      if (existing.some((agent) => agent.agent_id === agentId)) return current;
      return {
        kind: "ready",
        agents: [
          ...existing,
          {
            agent_id: agentId,
            spend_usd: 0,
            calls: 0,
            blocked_calls: 0,
            is_paused: false,
            budget_limit_usd: 0,
            rate_limit_rpm: 30,
            breaker_enabled: false,
            circuit_tripped: false,
            auto_downgrade: false,
          },
        ],
      };
    });
    setSelectedId(agentId);
    setRegistering(false);
    setRegisterValue("");
  };

  return (
    <div className="animate-bb-fade-up space-y-10">
      {/* Header + Quick Actions */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-hairline pb-6">
        <div className="space-y-1">
          <h1 className="min-w-0 break-words text-[24px] font-semibold leading-[32px] tracking-[-0.02em] text-ink">
            Cost audit
          </h1>
          <p className="text-[14px] leading-[20px] text-muted">
            Inspect gateway topology, track tier spend across the fleet, and run the 3-stage LangGraph autopsy.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {defaultAutopsyTarget && (
            <button
              type="button"
              disabled={autopsy.kind === "running"}
              onClick={() => void onRunAutopsy(defaultAutopsyTarget)}
              className="inline-flex min-h-[36px] items-center gap-2 rounded-lg bg-signal px-4 py-2 text-[13px] font-medium text-surface transition-colors hover:bg-signal/90 active:translate-y-px disabled:opacity-50"
            >
              <IconBolt />
              {autopsy.kind === "running"
                ? `Auditing ${autopsy.agentId}`
                : `Run autopsy: ${defaultAutopsyTarget}`}
            </button>
          )}
          <Link
            to="/report"
            className="inline-flex min-h-[36px] items-center gap-2 rounded-lg border border-hairline bg-surface px-3.5 py-2 text-[13px] font-medium text-ink transition-colors hover:border-muted active:translate-y-px"
          >
            Cost reports
            <IconArrowRight />
          </Link>
        </div>
      </header>

      {/* Fleet Audit Summary Strip */}
      <section aria-label="Fleet audit summary">
        <dl className="grid grid-cols-2 gap-4 rounded-card border border-hairline bg-surface p-6 sm:grid-cols-4">
          <div className="min-w-0">
            <dt className="text-[12px] text-muted">Monitored agents</dt>
            <dd className="numeric mt-1 font-mono text-[20px] font-semibold text-ink">
              {agents.length}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[12px] text-muted">Fleet spend</dt>
            <dd className="numeric mt-1 font-mono text-[20px] font-semibold text-ink">
              {usd(fleetSpend)}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[12px] text-muted">Blocked calls (429)</dt>
            <dd className="numeric mt-1 font-mono text-[20px] font-semibold text-ink">
              {fleetBlocked.toLocaleString()}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[12px] text-muted">
              {autopsy.kind === "ready" && autopsy.result
                ? `Flagged waste (${autopsy.agentId})`
                : "Tripped breakers"}
            </dt>
            <dd
              className={`numeric mt-1 font-mono text-[20px] font-semibold ${
                (autopsy.kind === "ready" && flaggedWaste > 0) || trippedCount > 0
                  ? "text-signal"
                  : "text-ink"
              }`}
            >
              {autopsy.kind === "ready" && autopsy.result
                ? autopsy.result.partial
                  ? "Incomplete"
                  : usd(flaggedWaste)
                : trippedCount}
            </dd>
          </div>
        </dl>
      </section>

      {/* Fleet Spend & Model Tier Graphs */}
      <section aria-label="Fleet telemetry charts" className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <div className="rounded-card border border-hairline bg-surface p-6">
          <AgentBudgetChart
            rows={analytics?.by_agent ?? []}
            tiers={analytics?.tiers ?? []}
          />
        </div>
        <div className="rounded-card border border-hairline bg-surface p-6">
          <ModelSpendChart tiers={analytics?.tiers ?? []} />
        </div>
      </section>

      {/* Canvas + right-hand inspector */}
      <section
        aria-label="Agent gateway canvas"
        className="flex h-[560px] w-full overflow-hidden rounded-panel border border-hairline bg-surface"
      >
        <div className="min-h-0 min-w-0 flex-1">
          {agentsState.kind === "loading" ? (
            <div className="flex h-full items-center px-6">
              <p className="text-[14px] leading-[20px] text-muted">Loading agents.</p>
            </div>
          ) : agentsState.kind === "error" ? (
            <div className="flex h-full items-center px-6">
              <p className="flex items-center gap-2 text-[14px] leading-[20px] text-signal">
                <IconAlert />
                {agentsState.message}
              </p>
            </div>
          ) : agents.length === 0 ? (
            <div className="flex h-full flex-col justify-center px-6">
              <p className="text-[14px] leading-[20px] text-muted">
                No agents intercepted yet.
              </p>
              <button
                type="button"
                onClick={onRegister}
                className="mt-4 inline-flex w-fit items-center gap-2 rounded-lg border border-hairline bg-surface px-3 py-2 text-[14px] font-medium leading-[20px] text-ink transition-colors hover:border-ink"
              >
                Register agent
                <IconArrowRight />
              </button>
            </div>
          ) : (
            <AgentGraph
              agents={agents}
              selectedAgentId={selectedId}
              onSelectAgent={(id) => {
                setSelectedId(id);
                setAutopsy((current) =>
                  current.kind === "ready" && current.agentId === id
                    ? current
                    : { kind: "idle" },
                );
              }}
              onRegisterAgent={onRegister}
            />
          )}
        </div>

        {selected && (
          <NodeInspector
            key={selected.agent_id}
            agent={selected}
            liveSpendUsd={selected.spend_usd}
            onClose={() => setSelectedId(null)}
            onSaved={(draft) => onSaved(selected.agent_id, draft)}
            onResetPolicy={onReset}
            onRunAutopsy={onRunAutopsy}
          />
        )}
      </section>

      {/* Register-agent inline flow */}
      {registering && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/20 p-6"
          onClick={() => setRegistering(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="register-title"
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-md rounded-dialog border border-hairline bg-surface p-8"
          >
            <div className="flex items-start justify-between gap-8">
              <h2
                id="register-title"
                className="text-[18px] font-semibold leading-[24px] text-ink"
              >
                Register agent
              </h2>
              <button
                type="button"
                onClick={() => setRegistering(false)}
                aria-label="Close"
                className="rounded-lg p-1 text-muted transition-colors hover:text-ink"
              >
                <IconX />
              </button>
            </div>

            <label
              htmlFor="register-agent"
              className="mt-8 block text-[14px] leading-[20px] text-muted"
            >
              Agent ID
            </label>
            <input
              id="register-agent"
              ref={registerRef}
              value={registerValue}
              onChange={(event) => setRegisterValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") submitRegister();
                if (event.key === "Escape") setRegistering(false);
              }}
              placeholder="research-bot"
              spellCheck={false}
              className="mt-2 w-full rounded-lg bg-paper px-3 py-2 font-mono text-[14px] leading-[20px] text-ink placeholder:text-muted focus:outline-none"
            />

            <div className="mt-8 flex justify-end gap-4">
              <button
                type="button"
                onClick={() => setRegistering(false)}
                className="rounded-lg border border-hairline bg-surface px-4 py-2 text-[14px] font-medium leading-[20px] text-muted transition-colors hover:border-muted hover:text-ink"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={submitRegister}
                disabled={slugify(registerValue).length === 0}
                className="rounded-lg bg-signal px-4 py-2 text-[14px] font-medium leading-[20px] text-surface transition-colors hover:bg-signal/90 disabled:bg-hairline disabled:text-muted"
              >
                Add to canvas
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Autopsy output + charts */}
      <section aria-labelledby="autopsy-heading" className="space-y-6">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <div className="space-y-1">
            <h2
              id="autopsy-heading"
              className="text-[18px] font-semibold leading-[24px] text-ink"
            >
              Autopsy findings
            </h2>
            <p className="text-[13px] text-muted">
              24-hour lookback across semantic loop redundancy and model tier overspend
            </p>
          </div>
          {autopsy.kind === "ready" && autopsy.result && (
            <p
              className={`numeric font-mono text-[14px] leading-[20px] ${
                autopsy.result.partial ? "text-muted" : "text-signal"
              }`}
            >
              {autopsy.result.partial
                ? "Incomplete scan"
                : `${usd(flaggedWaste)} recoverable`}
            </p>
          )}
        </div>

        {autopsy.kind === "idle" && (
          <div className="rounded-card border border-hairline bg-surface p-6">
            <p className="text-[14px] leading-[20px] text-muted">
              No autopsy run yet. Select a node in the topology canvas or click{" "}
              <span className="font-medium text-ink">Run autopsy</span> above to score loops and overspend.
            </p>
          </div>
        )}

        {autopsy.kind === "running" && (
          <div className="rounded-card border border-hairline bg-surface p-6">
            <p className="text-[14px] leading-[20px] text-muted">
              Running 3-stage LangGraph autopsy for{" "}
              <span className="font-mono text-ink">{autopsy.agentId}</span>…
            </p>
          </div>
        )}

        {autopsy.kind === "ready" && autopsy.result === null && (
          <div className="rounded-card border border-hairline bg-surface p-6">
            <p className="flex items-center gap-2 text-[14px] leading-[20px] text-signal">
              <IconAlert />
              {autopsy.message ?? "Autopsy failed"}
            </p>
          </div>
        )}

        {autopsy.kind === "ready" && autopsy.result && (
          <div className="space-y-8">
            <StageErrors result={autopsy.result} />

            <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
              <WasteChart
                loopWasteUsd={
                  autopsy.result.redundancy_output.error
                    ? null
                    : autopsy.result.redundancy_output.total_waste_usd
                }
                overspendUsd={
                  autopsy.result.router_output.error
                    ? null
                    : autopsy.result.router_output.total_overspend_usd
                }
              />
              <AutopsyRouterChart
                flags={autopsy.result.router_output.flags}
                error={autopsy.result.router_output.error}
              />
            </div>

            <FlagTable result={autopsy.result} />
          </div>
        )}
      </section>
    </div>
  );
}

function StageErrors({ result }: { result: AuditResult }) {
  const stages = [
    { name: "Loop detection", error: result.redundancy_output.error },
    { name: "Model routing", error: result.router_output.error },
    { name: "Report generation", error: result.report_output?.error ?? null },
  ].filter((stage) => stage.error);

  if (stages.length === 0) return null;

  return (
    <div className="space-y-3 rounded-card border border-signal/40 bg-surface p-6">
      {stages.map((stage) => (
        <div key={stage.name} className="flex items-start gap-2">
          <span className="mt-[2px] shrink-0 text-signal">
            <IconAlert />
          </span>
          <div className="min-w-0">
            <p className="text-[14px] font-medium leading-[20px] text-signal">
              {stage.name} failed
            </p>
            <p className="mt-1 break-words font-mono text-[13px] leading-[20px] text-muted">
              {stage.error}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

function FlagTable({ result }: { result: AuditResult }) {
  const loopFlags = result.redundancy_output.flags;
  const routerFlags = result.router_output.flags;

  if (loopFlags.length === 0 && routerFlags.length === 0) {
    if (result.partial) {
      return (
        <p className="text-[14px] leading-[20px] text-muted">
          No findings available: a stage above failed before it could scan.
        </p>
      );
    }
    return (
      <p className="text-[14px] leading-[20px] text-muted">
        No flagged calls in the last 24 hours.
      </p>
    );
  }

  return (
    <div className="space-y-8">
      {loopFlags.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-[16px] font-semibold leading-[24px] text-ink">
            Loop waste ({loopFlags.length})
          </h3>
          <div className="overflow-x-auto rounded-card border border-hairline bg-surface">
            <table className="w-full min-w-[640px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-hairline text-muted">
                  <th className="px-4 py-3 font-medium">Call pair</th>
                  <th className="px-4 py-3 font-medium">Root cause</th>
                  <th className="px-4 py-3 text-right font-medium">Similarity</th>
                  <th className="px-4 py-3 text-right font-medium">Wasted</th>
                </tr>
              </thead>
              <tbody>
                {loopFlags.map((flag) => (
                  <tr
                    key={`${flag.call_id_1}-${flag.call_id_2}`}
                    className="border-b border-hairline last:border-b-0"
                  >
                    <td className="numeric whitespace-nowrap px-4 py-3 font-mono text-ink">
                      #{flag.call_id_1} / #{flag.call_id_2}
                    </td>
                    <td className="px-4 py-3 text-muted">
                      {flag.root_cause || "Repeated prompt"}
                    </td>
                    <td className="numeric whitespace-nowrap px-4 py-3 text-right font-mono text-muted">
                      {(flag.similarity_score * 100).toFixed(1)}%
                    </td>
                    <td className="numeric whitespace-nowrap px-4 py-3 text-right font-mono font-medium text-signal">
                      {usd(flag.wasted_usd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {routerFlags.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-[16px] font-semibold leading-[24px] text-ink">
            Model overspend ({routerFlags.length})
          </h3>
          <div className="overflow-x-auto rounded-card border border-hairline bg-surface">
            <table className="w-full min-w-[680px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-hairline text-muted">
                  <th className="px-4 py-3 font-medium">Call</th>
                  <th className="px-4 py-3 font-medium">Model</th>
                  <th className="px-4 py-3 text-right font-medium">Complexity</th>
                  <th className="px-4 py-3 font-medium">Prompt preview</th>
                  <th className="px-4 py-3 text-right font-medium">Overspend</th>
                </tr>
              </thead>
              <tbody>
                {routerFlags.map((flag) => (
                  <tr
                    key={flag.call_id}
                    className="border-b border-hairline last:border-b-0"
                  >
                    <td className="numeric whitespace-nowrap px-4 py-3 font-mono text-ink">
                      #{flag.call_id}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-muted">
                      {flag.model_used}
                    </td>
                    <td className="numeric whitespace-nowrap px-4 py-3 text-right font-mono text-muted">
                      {flag.complexity_score}/10
                    </td>
                    <td className="max-w-xs truncate px-4 py-3 text-ink">
                      {flag.prompt_preview}
                    </td>
                    <td className="numeric whitespace-nowrap px-4 py-3 text-right font-mono font-medium text-signal">
                      {usd(flag.overspend_usd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
