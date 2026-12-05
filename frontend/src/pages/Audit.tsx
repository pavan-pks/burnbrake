

import { Link } from "react-router-dom";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AgentGraph from "@/components/AgentGraph";
import NodeInspector from "@/components/NodeInspector";
import WasteChart from "@/components/WasteChart";
import { IconAlert, IconArrowRight, IconX } from "@/components/icons";
import {
  getAgents,
  resetPolicy,
  runAudit,
  type Agent,
  type AgentPolicyDraft,
  type AuditResult,
} from "@/lib/api";

const POLL_MS = 5_000;

type AgentsState =
  | { kind: "loading" }
  | { kind: "ready"; agents: Agent[] }
  | { kind: "error"; message: string };

type AutopsyState =
  | { kind: "idle" }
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
            ? { ...agent, auto_downgrade: false, loop_breaker: false, circuit_open: false }
            : agent,
        ),
      };
    });
  }, [selected]);

  const onRunAutopsy = useCallback(async (agentId: string) => {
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
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-hairline pb-6">
        <div className="space-y-1">
          <h1 className="min-w-0 break-words text-[24px] font-semibold leading-[32px] tracking-[-0.02em] text-ink">
            Cost audit
          </h1>
          <p className="text-[14px] leading-[20px] text-muted">
            Select an agent node on the topology canvas to tune its policy or run a 3-stage LangGraph autopsy.
          </p>
        </div>
        <Link
          to="/report"
          className="inline-flex min-h-[36px] items-center gap-2 rounded-lg border border-hairline bg-surface px-3.5 py-2 text-[13px] font-medium text-ink transition-colors hover:border-muted"
        >
          Cost reports
          <IconArrowRight />
        </Link>
      </header>

      {/* Canvas + right-hand inspector, one surface, no nested boxes. */}
      <section
        aria-label="Agent gateway canvas"
        className="flex h-[680px] w-full overflow-hidden rounded-panel border border-hairline bg-surface"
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

      {/* Register-agent inline flow: one field, no modal stacking. */}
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

      {/* Autopsy output for whichever agent last ran. */}
      <section aria-labelledby="autopsy-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-8">
          <h2
            id="autopsy-heading"
            className="text-[18px] font-semibold leading-[24px] text-ink"
          >
            Autopsy
          </h2>
          {autopsy.kind === "ready" && autopsy.result && (
            <p
              className={`numeric font-mono text-[14px] leading-[20px] ${
                autopsy.result.partial ? "text-muted" : "text-signal"
              }`}
            >
              {autopsy.result.partial ? "Incomplete" : usd(flaggedWaste)}
            </p>
          )}
        </div>

        {autopsy.kind === "idle" && (
          <p className="mt-4 text-[14px] leading-[20px] text-muted">
            No autopsy run. Select an agent and run one from its panel.
          </p>
        )}

        {autopsy.kind === "ready" && autopsy.result === null && (
          <p className="mt-4 flex items-center gap-2 text-[14px] leading-[20px] text-signal">
            <IconAlert />
            {autopsy.message ?? "Autopsy failed"}
          </p>
        )}

        {autopsy.kind === "ready" && autopsy.result && (
          <div className="mt-4">
            <StageErrors result={autopsy.result} />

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

            <div className="mt-8">
              <FlagList result={autopsy.result} />
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

/**
 * Lists whatever an audit stage failed on.
 *
 * The backend routes a failed node through `error_handler_node`, which returns
 * the stage with an `error` string and empty flags. Rendering that as "no
 * flagged calls" would assert the agent is clean when in fact nothing was
 * examined, so the failure is surfaced explicitly here.
 */
function StageErrors({ result }: { result: AuditResult }) {
  const stages = [
    { name: "Loop detection", error: result.redundancy_output.error },
    { name: "Model routing", error: result.router_output.error },
    { name: "Report generation", error: result.report_output?.error ?? null },
  ].filter((stage) => stage.error);

  if (stages.length === 0) return null;

  return (
    <div className="space-y-4">
      {stages.map((stage) => (
        <div key={stage.name} className="flex items-start gap-2">
          <span className="mt-[2px] shrink-0 text-signal">
            <IconAlert />
          </span>
          <div className="min-w-0">
            <p className="text-[14px] font-medium leading-[20px] text-signal">
              {stage.name} failed
            </p>
            <p className="mt-1 break-words font-mono text-[14px] leading-[20px] text-muted">
              {stage.error}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

function FlagList({ result }: { result: AuditResult }) {
  const loopFlags = result.redundancy_output.flags;
  const routerFlags = result.router_output.flags;

  if (loopFlags.length === 0 && routerFlags.length === 0) {
    // A stage that errored contributes no flags, so "nothing found" would be a
    // lie. Only assert a clean result when every stage actually ran.
    if (result.partial) {
      return (
        <p className="text-[14px] leading-[20px] text-muted">
          No findings available — a stage above failed before it could scan.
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
        <div>
          <h3 className="text-[18px] font-semibold leading-[24px] text-ink">Loop Waste</h3>
          <ul>
            {loopFlags.map((flag) => (
              <li
                key={`${flag.call_id_1}-${flag.call_id_2}`}
                className="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-2 py-4"
              >
                <div className="min-w-0">
                  <p className="numeric font-mono text-[14px] leading-[20px] text-ink">
                    Call {flag.call_id_1} · Call {flag.call_id_2}
                  </p>
                  <p className="mt-1 text-[14px] leading-[20px] text-muted">
                    {flag.root_cause || "Repeated prompt"}
                  </p>
                </div>
                <div className="flex items-baseline gap-8">
                  <p className="numeric font-mono text-[14px] leading-[20px] text-muted">
                    {(flag.similarity_score * 100).toFixed(1)}%
                  </p>
                  <p className="numeric w-24 text-right font-mono text-[14px] leading-[20px] text-signal">
                    {usd(flag.wasted_usd)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {routerFlags.length > 0 && (
        <div>
          <h3 className="text-[18px] font-semibold leading-[24px] text-ink">
            Model Overspend
          </h3>
          <ul>
            {routerFlags.map((flag) => (
              <li
                key={flag.call_id}
                className="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-2 py-4"
              >
                <div className="min-w-0 flex-1">
                  <p className="numeric font-mono text-[14px] leading-[20px] text-ink">
                    Call {flag.call_id} · {flag.model_used} · {flag.complexity_score}/10
                  </p>
                  <p className="mt-1 truncate text-[14px] leading-[20px] text-muted">
                    {flag.prompt_preview}
                  </p>
                </div>
                <p className="numeric w-24 text-right font-mono text-[14px] leading-[20px] text-signal">
                  {usd(flag.overspend_usd)}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
