
import { useEffect, useMemo, useState } from "react";
import { IconAlert, IconArrowRight, IconCheck, IconRefresh, IconX } from "@/components/icons";
import {
  API_BASE_URL,
  saveAgentPolicy,
  type Agent,
  type AgentPolicyDraft,
} from "@/lib/api";

export type NodeInspectorProps = {
  agent: Agent;
  onClose: () => void;
  /**
   * Receives the policy the server actually persisted, not the local draft, so
   * the parent list stays in step with the database.
   */
  onSaved: (policy: AgentPolicyDraft) => void;
  onResetPolicy: () => Promise<void>;
  onRunAutopsy: (agentId: string) => Promise<void>;
  /** Live spend, refreshed by the page poll, so the meter keeps moving. */
  liveSpendUsd: number;
};

type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved" }
  | { kind: "error"; message: string };

function draftFrom(agent: Agent): AgentPolicyDraft {
  return {
    is_paused: agent.is_paused,
    budget_limit_usd: agent.budget_limit_usd,
    rate_limit_rpm: agent.rate_limit_rpm,
    breaker_enabled: agent.breaker_enabled,
    auto_downgrade: agent.auto_downgrade,
  };
}

/** Compares two drafts field by field, so "dirty" cannot miss a change. */
function sameDraft(a: AgentPolicyDraft, b: AgentPolicyDraft): boolean {
  return (
    a.is_paused === b.is_paused &&
    a.budget_limit_usd === b.budget_limit_usd &&
    a.rate_limit_rpm === b.rate_limit_rpm &&
    a.breaker_enabled === b.breaker_enabled &&
    a.auto_downgrade === b.auto_downgrade
  );
}

/* -------------------------------------------------------------------------- */
/* Small controls                                                             */
/* -------------------------------------------------------------------------- */

function Toggle({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-4 py-2 text-left disabled:opacity-40"
    >
      <span className="text-[14px] leading-[20px] text-ink">{label}</span>
      <span
        aria-hidden
        className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${
          checked ? "bg-signal" : "bg-hairline"
        }`}
      >
        <span
          className={`absolute left-1 top-1 h-4 w-4 rounded-full bg-surface transition-transform ${
            checked ? "translate-x-4" : "translate-x-0"
          }`}
        />
      </span>
    </button>
  );
}

function NumberField({
  id,
  label,
  prefix,
  suffix,
  value,
  min,
  step,
  onChange,
  disabled,
}: {
  id: string;
  label: string;
  prefix?: string;
  suffix?: string;
  value: number;
  min: number;
  step: number;
  onChange: (next: number) => void;
  disabled?: boolean;
}) {
  const [text, setText] = useState(String(value));

  useEffect(() => {
    setText(String(value));
  }, [value]);

  const commit = (raw: string) => {
    const parsed = Number.parseFloat(raw);
    if (Number.isFinite(parsed) && parsed >= min) onChange(parsed);
    else setText(String(value));
  };

  return (
    <div>
      <label htmlFor={id} className="block text-[14px] leading-[20px] text-muted">
        {label}
      </label>
      <div className="mt-2 flex items-center gap-2 rounded-lg bg-paper px-3 py-2">
        {prefix && (
          <span className="font-mono text-[14px] leading-[20px] text-muted">{prefix}</span>
        )}
        <input
          id={id}
          type="number"
          inputMode="decimal"
          min={min}
          step={step}
          disabled={disabled}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onBlur={(event) => commit(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit(event.currentTarget.value);
          }}
          className="numeric w-full bg-transparent font-mono text-[14px] leading-[20px] text-ink outline-none disabled:opacity-40 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
        />
        {suffix && (
          <span className="whitespace-nowrap font-mono text-[14px] leading-[20px] text-muted">
            {suffix}
          </span>
        )}
      </div>
    </div>
  );
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <div className="min-w-0">
        <p className="text-[14px] leading-[20px] text-muted">{label}</p>
        <p className="mt-1 truncate font-mono text-[14px] leading-[20px] text-ink">
          {value}
        </p>
      </div>
      <button
        type="button"
        onClick={copy}
        className="shrink-0 rounded-lg px-2 py-2 text-[14px] leading-[20px] text-muted transition-colors hover:text-ink"
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Panel                                                                      */
/* -------------------------------------------------------------------------- */

export default function NodeInspector({
  agent,
  onClose,
  onSaved,
  onResetPolicy,
  onRunAutopsy,
  liveSpendUsd,
}: NodeInspectorProps) {
  const [draft, setDraft] = useState<AgentPolicyDraft>(() => draftFrom(agent));
  /**
   * The last policy the server confirmed. `draft` is the edit buffer and this
   * is the baseline, so "dirty" compares against what is actually stored
   * rather than against a poll that may not have landed yet.
   */
  const [saved, setSaved] = useState<AgentPolicyDraft>(() => draftFrom(agent));
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const [resetting, setResetting] = useState(false);
  const [auditing, setAuditing] = useState(false);

  // Re-seed only when a *different* agent is inspected. Keying on the whole
  // object would wipe the "Policy saved" confirmation the moment the parent
  // echoes the saved policy back through the agent prop.
  useEffect(() => {
    const next = draftFrom(agent);
    setDraft(next);
    setSaved(next);
    setSave({ kind: "idle" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent.agent_id]);

  const snippetBaseUrl = useMemo(() => API_BASE_URL, []);

  const dirty = !sameDraft(draft, saved);

  const budgetPct =
    draft.budget_limit_usd > 0
      ? Math.min(100, Math.max(0, (liveSpendUsd / draft.budget_limit_usd) * 100))
      : 0;
  const overCap =
    draft.budget_limit_usd > 0 && liveSpendUsd >= draft.budget_limit_usd;

  const onSave = async () => {
    setSave({ kind: "saving" });
    try {
      const response = await saveAgentPolicy(agent.agent_id, draft);
      // Hydrate from what the server echoed back, not from the local draft:
      // if the backend clamped a value, the panel shows the clamped value.
      const persisted: AgentPolicyDraft = {
        is_paused: response.policy.is_paused,
        budget_limit_usd: response.policy.budget_limit_usd,
        rate_limit_rpm: response.policy.rate_limit_rpm,
        breaker_enabled: response.policy.breaker_enabled,
        auto_downgrade: response.policy.auto_downgrade,
      };
      setDraft(persisted);
      setSaved(persisted);
      setSave({ kind: "saved" });
      onSaved(persisted);
    } catch (error) {
      setSave({
        kind: "error",
        message: error instanceof Error ? error.message : "Save failed",
      });
    }
  };

  const onReset = async () => {
    setResetting(true);
    try {
      await onResetPolicy();
      // The reset endpoint restores backend defaults but returns no row, so the
      // baseline and the buffer are both cleared to the documented defaults.
      const cleared: AgentPolicyDraft = {
        is_paused: false,
        budget_limit_usd: 1,
        rate_limit_rpm: 30,
        breaker_enabled: false,
        auto_downgrade: false,
      };
      setDraft(cleared);
      setSaved(cleared);
    } finally {
      setResetting(false);
    }
  };

  const onAutopsy = async () => {
    setAuditing(true);
    try {
      await onRunAutopsy(agent.agent_id);
    } finally {
      setAuditing(false);
    }
  };

  return (
    <aside
      role="dialog"
      aria-label={`${agent.agent_id} policy`}
      className="flex h-full w-[360px] shrink-0 flex-col border-l border-hairline bg-surface"
    >
      <div className="flex shrink-0 items-start justify-between gap-4 px-6 py-6">
        <div className="min-w-0">
          <p className="truncate font-mono text-[18px] font-semibold leading-[24px] text-ink">
            {agent.agent_id}
          </p>
          <p className="numeric mt-1 font-mono text-[14px] leading-[20px] text-muted">
            {agent.calls} calls
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close panel"
          className="rounded-lg p-1 text-muted transition-colors hover:text-ink"
        >
          <IconX />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-8 pt-0">
        {/* Service status ------------------------------------------------- */}
        <section className="mt-8">
          <h2 className="text-[18px] font-semibold leading-[24px] text-ink">
            Service Status
          </h2>
          <div
            role="radiogroup"
            aria-label="Service status"
            className="mt-4 flex items-center gap-2"
          >
            {([false, true] as const).map((paused) => {
              const selected = draft.is_paused === paused;
              return (
                <button
                  key={String(paused)}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => {
                    setDraft((c) => ({ ...c, is_paused: paused }));
                    setSave({ kind: "idle" });
                  }}
                  className={`rounded-lg border px-3 py-2 text-[14px] font-medium leading-[20px] transition-colors ${
                    selected
                      ? paused
                        ? "border-signal bg-signal text-surface"
                        : "border-ink bg-ink text-surface"
                      : "border-hairline bg-surface text-muted hover:border-muted hover:text-ink"
                  }`}
                >
                  {paused ? "Paused" : "Active"}
                </button>
              );
            })}
          </div>
        </section>

        {/* Budget --------------------------------------------------------- */}
        <section className="mt-8">
          <h2 className="text-[18px] font-semibold leading-[24px] text-ink">Budget Cap</h2>

          <div className="mt-4">
            <NumberField
              id="budget-cap"
              label="Monthly cap"
              prefix="$"
              suffix="USD"
              value={draft.budget_limit_usd}
              min={0}
              step={0.01}
              disabled={save.kind === "saving"}
              onChange={(next) => {
                setDraft((c) => ({ ...c, budget_limit_usd: next }));
                setSave({ kind: "idle" });
              }}
            />
          </div>

          <div className="mt-4">
            <div className="flex items-baseline justify-between gap-4">
              <span className="numeric font-mono text-[14px] leading-[20px] text-ink">
                ${liveSpendUsd.toFixed(4)}
              </span>
              <span
                className={`numeric font-mono text-[14px] leading-[20px] ${
                  overCap ? "text-signal" : "text-muted"
                }`}
              >
                {draft.budget_limit_usd > 0 ? `${budgetPct.toFixed(0)}%` : "No cap"}
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(budgetPct)}
              aria-label="Spend against budget cap"
              className="mt-2 h-2 w-full overflow-hidden rounded-lg bg-hairline"
            >
              <div
                className={`h-full w-full origin-left rounded-lg transition-transform duration-300 ${
                  overCap ? "bg-signal" : "bg-ink"
                }`}
                style={{
                  transform: `scaleX(${Math.min(100, Math.max(0, budgetPct)) / 100})`,
                }}
              />
            </div>
          </div>
        </section>

        {/* Rate limit ------------------------------------------------------ */}
        <section className="mt-8">
          <h2 className="text-[18px] font-semibold leading-[24px] text-ink">Rate Limit</h2>
          <div className="mt-4">
            <NumberField
              id="rate-limit"
              label="Requests per minute"
              suffix="/ min"
              value={draft.rate_limit_rpm}
              min={0}
              step={1}
              disabled={save.kind === "saving"}
              onChange={(next) => {
                setDraft((c) => ({ ...c, rate_limit_rpm: Math.round(next) }));
                setSave({ kind: "idle" });
              }}
            />
          </div>
        </section>

        {/* Protection toggles ---------------------------------------------- */}
        <section className="mt-8">
          <h2 className="text-[18px] font-semibold leading-[24px] text-ink">Protection</h2>
          <div className="mt-2">
            <Toggle
              label="Auto-Downgrade"
              checked={draft.auto_downgrade}
              disabled={save.kind === "saving"}
              onChange={(next) => {
                setDraft((c) => ({ ...c, auto_downgrade: next }));
                setSave({ kind: "idle" });
              }}
            />
            <Toggle
              label="Breaker Enabled"
              checked={draft.breaker_enabled}
              disabled={save.kind === "saving"}
              onChange={(next) => {
                setDraft((c) => ({ ...c, breaker_enabled: next }));
                setSave({ kind: "idle" });
              }}
            />

            {/*
              Circuit state is reported, never edited. Whether the breaker has
              fired is decided by the gateway in response to traffic, so it is
              shown as a status row next to the armed/disarmed switch instead of
              being one more toggle that implies an operator can set it.
            */}
            <div className="flex w-full items-center justify-between gap-4 py-2">
              <span className="text-[14px] leading-[20px] text-ink">
                Circuit Tripped
              </span>
              <span
                role="status"
                className={`inline-flex items-center gap-2 text-[14px] font-medium leading-[20px] ${
                  agent.circuit_tripped ? "text-signal" : "text-muted"
                }`}
              >
                <span
                  aria-hidden
                  className={`h-2 w-2 rounded-full ${
                    agent.circuit_tripped ? "bg-signal" : "bg-hairline"
                  }`}
                />
                {agent.circuit_tripped ? "Tripped" : "Clear"}
              </span>
            </div>
            {draft.breaker_enabled && !agent.circuit_tripped && (
              <p className="mt-1 text-[14px] leading-[20px] text-muted">
                Armed and waiting for a runaway loop.
              </p>
            )}
          </div>

          <div className="mt-4 flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={onSave}
              disabled={save.kind === "saving" || !dirty}
              className="inline-flex items-center gap-2 rounded-lg bg-signal px-4 py-2 text-[14px] font-medium leading-[20px] text-surface transition-colors hover:bg-signal/90 disabled:bg-hairline disabled:text-muted"
            >
              {save.kind === "saving" ? "Saving" : "Save Policy"}
              <IconArrowRight />
            </button>

            <button
              type="button"
              onClick={onReset}
              disabled={resetting}
              className="inline-flex items-center gap-2 rounded-lg px-2 py-2 text-[14px] leading-[20px] text-muted transition-colors hover:text-ink disabled:opacity-40"
            >
              <IconRefresh />
              Reset
            </button>
          </div>

          {save.kind === "saved" && (
            <p className="mt-4 flex items-center gap-2 text-[14px] leading-[20px] text-muted">
              <IconCheck />
              Policy saved
            </p>
          )}
          {save.kind === "error" && (
            <p className="mt-4 flex items-start gap-2 text-[14px] leading-[20px] text-signal">
              <IconAlert />
              <span>{save.message}</span>
            </p>
          )}
        </section>

        {/* Connect real agent ---------------------------------------------- */}
        <section className="mt-8">
          <h2 className="text-[18px] font-semibold leading-[24px] text-ink">
            Connect Real Agent
          </h2>
          <div className="mt-2">
            <CopyRow label="base_url" value={snippetBaseUrl} />
            <CopyRow label="X-Agent-ID" value={agent.agent_id} />
          </div>

          <button
            type="button"
            onClick={onAutopsy}
            disabled={auditing}
            className="mt-4 inline-flex items-center gap-2 rounded-lg border border-hairline bg-surface px-4 py-2 text-[14px] font-medium leading-[20px] text-ink transition-colors hover:border-ink disabled:opacity-40"
          >
            {auditing ? "Running" : "Run Cost Autopsy"}
            <IconArrowRight />
          </button>
        </section>
      </div>
    </aside>
  );
}
