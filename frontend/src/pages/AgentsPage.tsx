import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import MetricCard from "@/components/MetricCard";
import SectionCard from "@/components/SectionCard";
import { IconConsole, IconKey, IconPower } from "@/components/Icons";
import {
  PROXY_BASE_URL,
  createCredential,
  getAgents,
  getAnalytics,
  getCalls,
  issueVirtualKey,
  listCredentials,
  resetPolicy,
  savePolicy,
  type AgentPolicy,
  type AnalyticsResponse,
  type CallRecord,
  type UpstreamCredential,
} from "@/lib/api";

type TimeRange = "1h" | "24h" | "7d";
const RANGE_HOURS: Record<TimeRange, number> = { "1h": 1, "24h": 24, "7d": 168 };

function usd(v: number, digits = 4): string {
  return `$${Number.isFinite(v) ? v.toFixed(digits) : "0.0000"}`;
}

function agentRiskRank(a: AgentPolicy): number {
  if (a.circuit_tripped) return 0;
  if (a.is_paused) return 1;
  const cap = Number(a.budget_limit_usd ?? 0);
  const spend = Number(a.spend_usd ?? 0);
  if (cap > 0 && spend / cap >= 0.8) return 2;
  return 3;
}

export default function AgentsPage() {
  const navigate = useNavigate();

  const [agents, setAgents] = useState<AgentPolicy[]>([]);
  const [calls, setCalls] = useState<CallRecord[]>([]);
  const [timeRange, setTimeRange] = useState<TimeRange>("24h");
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [credentials, setCredentials] = useState<UpstreamCredential[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // + New Agent Modal Wizard state
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);

  // Step 1: Credential
  const [credMode, setCredMode] = useState<"existing" | "new">("existing");
  const [selectedCredId, setSelectedCredId] = useState<number | "">("");
  const [credLabel, setCredLabel] = useState("Default Provider Key");
  const [provider, setProvider] = useState("openai");
  const [upstreamKey, setUpstreamKey] = useState("");

  // Step 2: Agent & Rules
  const [agentId, setAgentId] = useState("support-bot");
  const [budgetCap, setBudgetCap] = useState("5.00");
  const [rpmLimit, setRpmLimit] = useState("30");
  const [allowedPurpose, setAllowedPurpose] = useState("Customer support ticket triage");
  const [autoDowngrade, setAutoDowngrade] = useState(true);

  // Step 3: Issued Key
  const [issuedSecret, setIssuedSecret] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const results = await Promise.allSettled([
      getAgents(),
      getAnalytics(),
      listCredentials(),
      getCalls(200),
    ]);

    if (results[0].status === "fulfilled") setAgents(results[0].value);
    if (results[1].status === "fulfilled") setAnalytics(results[1].value);
    if (results[2].status === "fulfilled") {
      const creds = results[2].value;
      setCredentials(creds);
      if (creds.length > 0) {
        setSelectedCredId((prev) => prev || creds[0].id);
      } else {
        setCredMode("new");
      }
    }
    if (results[3].status === "fulfilled") setCalls(results[3].value);

    const firstRejected = results.find(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );
    if (firstRejected) {
      const msg =
        firstRejected.reason instanceof Error
          ? firstRejected.reason.message
          : "Failed to load agents";
      setError(
        msg.toLowerCase().includes("operator") || msg.includes("401")
          ? `Operator API key required: ${msg}. Enter X-Operator-Key in the top bar.`
          : msg,
      );
    } else {
      setError(null);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const openWizard = () => {
    setWizardStep(1);
    setCredMode(credentials.length > 0 ? "existing" : "new");
    setIssuedSecret(null);
    setError(null);
    setWizardOpen(true);
  };

  const onStep1Submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (credMode === "existing") {
      if (!selectedCredId) {
        setError("Select an upstream credential or add a new one.");
        return;
      }
      setWizardStep(2);
      return;
    }

    if (!upstreamKey.trim()) {
      setError("Enter an upstream API key.");
      return;
    }
    setBusy(true);
    try {
      const created = await createCredential({
        label: credLabel.trim() || `${provider} key`,
        provider,
        api_key: upstreamKey.trim(),
      });
      setUpstreamKey("");
      setSelectedCredId(created.id);
      await refresh();
      setWizardStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to store credential");
    } finally {
      setBusy(false);
    }
  };

  const onStep2Submit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanId = agentId.trim();
    if (!cleanId) return;
    setBusy(true);
    setError(null);
    try {
      await savePolicy(cleanId, {
        is_paused: false,
        budget_limit_usd: Number(budgetCap) || 5,
        rate_limit_rpm: Number(rpmLimit) || 30,
        breaker_enabled: true,
        auto_downgrade: autoDowngrade,
        allowed_purpose: allowedPurpose.trim(),
      });
      await refresh();
      setWizardStep(3);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save agent rules");
    } finally {
      setBusy(false);
    }
  };

  const onIssueKey = async () => {
    if (!selectedCredId || !agentId.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await issueVirtualKey({
        agent_id: agentId.trim(),
        credential_id: Number(selectedCredId),
        label: `${agentId.trim()} virtual key`,
      });
      setIssuedSecret(res.key);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to issue virtual key");
    } finally {
      setBusy(false);
    }
  };

  const onTogglePause = async (agent: AgentPolicy) => {
    setBusy(true);
    setError(null);
    try {
      await savePolicy(agent.agent_id, {
        is_paused: !agent.is_paused,
        budget_limit_usd: agent.budget_limit_usd,
        rate_limit_rpm: agent.rate_limit_rpm,
        breaker_enabled: agent.breaker_enabled,
        auto_downgrade: agent.auto_downgrade,
        allowed_purpose: agent.allowed_purpose,
      });
      setNotice(
        `${agent.agent_id} ${!agent.is_paused ? "paused" : "resumed"}.`,
      );
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update agent state");
    } finally {
      setBusy(false);
    }
  };

  const onResetBreaker = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      await resetPolicy(id);
      setNotice(`Circuit breaker reset for ${id}.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset breaker");
    } finally {
      setBusy(false);
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(`Copied ${label}.`);
    } catch {
      setError(`Could not copy ${label}.`);
    }
  };

  const activeCount = agents.filter((a) => !a.is_paused && !a.circuit_tripped).length;

  const filteredCalls = useMemo(() => {
    const cutoff = Date.now() - RANGE_HOURS[timeRange] * 3600_000;
    return calls.filter((c) => {
      if (!c.timestamp) return true;
      const ms = Date.parse(c.timestamp);
      return Number.isNaN(ms) || ms >= cutoff;
    });
  }, [calls, timeRange]);

  const fleetStats = useMemo(() => {
    if (calls.length === 0) {
      const s = analytics?.summary;
      return {
        spend: s?.total_spend_usd ?? 0,
        unprotected: s?.total_unprotected_usd ?? 0,
        saved: s?.total_saved_usd ?? 0,
        rate: s?.savings_rate_pct ?? 0,
      };
    }
    let spend = 0;
    let unprotected = 0;
    let saved = 0;
    for (const c of filteredCalls) {
      spend += Number(c.cost_usd ?? 0);
      unprotected += Number(c.unprotected_cost_usd ?? 0);
      saved += Number(c.saved_usd ?? 0);
    }
    return {
      spend,
      unprotected,
      saved,
      rate: unprotected > 0 ? (saved / unprotected) * 100 : 0,
    };
  }, [calls.length, filteredCalls, analytics]);

  const sortedAgents = useMemo(() => {
    return [...agents].sort((a, b) => {
      const rankDiff = agentRiskRank(a) - agentRiskRank(b);
      if (rankDiff !== 0) return rankDiff;
      return Number(b.spend_usd ?? 0) - Number(a.spend_usd ?? 0);
    });
  }, [agents]);

  return (
    <>
      <header className="row-between">
        <div>
          <h1>Your agents</h1>
          <p>
            Manage each AI agent, configure spend and purpose rules, and inspect live traffic.
          </p>
        </div>
        <div className="row">
          <div className="row" role="group" aria-label="Time range" style={{ gap: 4 }}>
            {(["1h", "24h", "7d"] as const).map((r) => (
              <button
                key={r}
                type="button"
                className={`btn btn-sm${timeRange === r ? " btn-cyan" : ""}`}
                onClick={() => setTimeRange(r)}
              >
                {r}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-cyan" onClick={openWizard}>
            <IconPower size={15} />
            <span>+ New Agent</span>
          </button>
        </div>
      </header>

      {error && (
        <div role="alert" className="alert-error">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="alert-ok">
          {notice}
        </div>
      )}

      {/* Top KPI Strip + Agents List OR Actionable Empty State */}
      {agents.length === 0 ? (
        <SectionCard title="No agents configured yet">
          <div className="stack" style={{ gap: 12 }}>
            <p style={{ fontSize: "0.9rem" }}>
              Connect a provider API key, set a dollar cap and allowed purpose, and issue a scoped{" "}
              <code className="mono">bb_live_...</code> virtual key in under 60 seconds.
            </p>
            <div className="row">
              <button type="button" className="btn btn-cyan" onClick={openWizard}>
                <IconPower size={15} />
                <span>+ New Agent</span>
              </button>
              <Link to="/docs" className="btn">
                Read Docs
              </Link>
            </div>
          </div>
        </SectionCard>
      ) : (
        <>
          <section className="grid-3" aria-label="Fleet summary">
            <MetricCard
              label="Active Agents"
              value={String(activeCount)}
              sub={`${agents.length} total registered`}
              accent="cyan"
            />
            <MetricCard
              label={`Total Spend (${timeRange})`}
              value={usd(fleetStats.spend)}
              sub={`Without BurnBrake: ${usd(fleetStats.unprotected)}`}
              accent="coral"
            />
            <MetricCard
              label={`Estimated Savings (${timeRange})`}
              value={usd(fleetStats.saved)}
              sub={`${fleetStats.rate.toFixed(1)}% saved`}
              accent="lime"
            />
          </section>

          <SectionCard
            title="Your agents"
            subtitle="Sorted by risk (Tripped → Paused → High Utilization → Active). Click any agent to inspect."
          >
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Agent ID</th>
                    <th>Status</th>
                    <th>Spend vs Cap</th>
                    <th>Allowed purpose</th>
                    <th style={{ textAlign: "right" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedAgents.map((a) => {
                    const spend = Number(a.spend_usd ?? 0);
                    const cap = Number(a.budget_limit_usd ?? 0);
                    const pct = cap > 0 ? Math.min(100, (spend / cap) * 100) : 0;
                    const statusLabel = a.is_paused
                      ? "❚❚ Paused"
                      : a.circuit_tripped
                        ? "▲ Tripped"
                        : "● Active";

                    return (
                      <tr key={a.agent_id}>
                        <td>
                          <Link
                            to={`/agents/${encodeURIComponent(a.agent_id)}`}
                            className="mono"
                            style={{ color: "var(--neon-cyan)", fontWeight: 600 }}
                          >
                            {a.agent_id}
                          </Link>
                        </td>
                        <td>
                          <div className="row" style={{ gap: 6 }}>
                            <span
                              className={`pill ${
                                a.is_paused || a.circuit_tripped ? "pill-coral" : "pill-lime"
                              }`}
                            >
                              {statusLabel}
                            </span>
                            {a.enforcement_mode === "shadow" && (
                              <span
                                className="pill mono"
                                style={{
                                  background: "rgba(251, 191, 36, 0.14)",
                                  borderColor: "var(--neon-amber)",
                                  color: "var(--neon-amber)",
                                }}
                              >
                                ⊘ Shadow
                              </span>
                            )}
                          </div>
                        </td>
                        <td style={{ minWidth: 190 }}>
                          <div className="stack" style={{ gap: 5 }}>
                            <div className="mono numeric" style={{ fontSize: "0.78rem" }}>
                              {usd(spend, 2)} / {cap > 0 ? `$${cap.toFixed(2)}` : "Uncapped"}
                            </div>
                            <div
                              style={{
                                height: 6,
                                borderRadius: 999,
                                background: "var(--bg-elevated)",
                                border: "1px solid var(--border)",
                                overflow: "hidden",
                              }}
                            >
                              <div
                                style={{
                                  width: "100%",
                                  height: "100%",
                                  transform: `scaleX(${Math.max(spend > 0 ? 0.02 : 0, pct / 100)})`,
                                  transformOrigin: "left",
                                  background:
                                    a.circuit_tripped || pct >= 100
                                      ? "var(--neon-coral)"
                                      : pct >= 80
                                        ? "var(--neon-cyan)"
                                        : "var(--neon-lime)",
                                  transition: "transform 220ms ease",
                                }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="truncate" title={a.allowed_purpose}>
                          {a.allowed_purpose || "Unrestricted"}
                        </td>
                        <td style={{ textAlign: "right" }}>
                          <div className="row" style={{ justifyContent: "flex-end" }}>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={busy}
                              onClick={() => void onTogglePause(a)}
                            >
                              {a.is_paused ? "Resume" : "Pause"}
                            </button>
                            {a.circuit_tripped && (
                              <button
                                type="button"
                                className="btn btn-sm btn-coral"
                                disabled={busy}
                                onClick={() => void onResetBreaker(a.agent_id)}
                              >
                                Reset
                              </button>
                            )}
                            <Link
                              to={`/agents/${encodeURIComponent(a.agent_id)}`}
                              className="btn btn-sm btn-cyan"
                            >
                              Configure →
                            </Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </>
      )}

      {/* + New Agent Modal Wizard */}
      {wizardOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="New Agent Wizard"
          style={{
            position: "fixed",
            inset: 0,
            background: "var(--backdrop)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
            zIndex: 70,
          }}
          onClick={() => setWizardOpen(false)}
        >
          <div
            className="card stack"
            style={{
              width: "min(540px, 100%)",
              maxHeight: "90vh",
              overflowY: "auto",
              gap: 16,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="row-between">
              <div>
                <div className="metric-label">Step {wizardStep} of 3</div>
                <h2 style={{ marginTop: 2 }}>
                  {wizardStep === 1
                    ? "Connect upstream provider key"
                    : wizardStep === 2
                      ? "Set agent limits and purpose"
                      : "Issue virtual key"}
                </h2>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setWizardOpen(false)}
              >
                Close
              </button>
            </div>

            {wizardStep === 1 && (
              <form onSubmit={(e) => void onStep1Submit(e)} className="stack">
                {credentials.length > 0 && (
                  <div className="row">
                    <button
                      type="button"
                      className={`btn btn-sm${credMode === "existing" ? " btn-cyan" : ""}`}
                      onClick={() => setCredMode("existing")}
                    >
                      Use existing key
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm${credMode === "new" ? " btn-cyan" : ""}`}
                      onClick={() => setCredMode("new")}
                    >
                      Add new provider key
                    </button>
                  </div>
                )}

                {credMode === "existing" && credentials.length > 0 ? (
                  <div className="field">
                    <label htmlFor="wizard-cred-select">Upstream credential</label>
                    <select
                      id="wizard-cred-select"
                      className="select"
                      value={selectedCredId}
                      onChange={(e) =>
                        setSelectedCredId(e.target.value ? Number(e.target.value) : "")
                      }
                    >
                      {credentials.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label} ({c.provider} {c.key_hint})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <>
                    <div className="field">
                      <label htmlFor="wizard-cred-label">Label</label>
                      <input
                        id="wizard-cred-label"
                        className="input"
                        value={credLabel}
                        onChange={(e) => setCredLabel(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="wizard-provider">Provider</label>
                      <select
                        id="wizard-provider"
                        className="select"
                        value={provider}
                        onChange={(e) => setProvider(e.target.value)}
                      >
                        <option value="openai">OpenAI</option>
                        <option value="anthropic">Anthropic</option>
                        <option value="gemini">Google Gemini</option>
                        <option value="groq">Groq</option>
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="wizard-api-key">Upstream API key</label>
                      <input
                        id="wizard-api-key"
                        type="password"
                        className="input mono"
                        placeholder="sk-... or gsk_..."
                        value={upstreamKey}
                        onChange={(e) => setUpstreamKey(e.target.value)}
                      />
                    </div>
                  </>
                )}

                <div className="row-between">
                  <span className="muted" style={{ fontSize: "0.78rem" }}>
                    Encrypted server-side with Fernet.
                  </span>
                  <button type="submit" className="btn btn-cyan" disabled={busy}>
                    Continue →
                  </button>
                </div>
              </form>
            )}

            {wizardStep === 2 && (
              <form onSubmit={(e) => void onStep2Submit(e)} className="stack">
                <div className="field">
                  <label htmlFor="wizard-agent-id">Agent ID</label>
                  <input
                    id="wizard-agent-id"
                    className="input mono"
                    value={agentId}
                    onChange={(e) => setAgentId(e.target.value)}
                  />
                </div>
                <div className="grid-2" style={{ gap: 10 }}>
                  <div className="field">
                    <label htmlFor="wizard-budget">Budget cap ($)</label>
                    <input
                      id="wizard-budget"
                      type="number"
                      step="0.01"
                      min="0.01"
                      className="input mono"
                      value={budgetCap}
                      onChange={(e) => setBudgetCap(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="wizard-rpm">RPM limit</label>
                    <input
                      id="wizard-rpm"
                      type="number"
                      min="1"
                      className="input mono"
                      value={rpmLimit}
                      onChange={(e) => setRpmLimit(e.target.value)}
                    />
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="wizard-purpose">Allowed purpose</label>
                  <input
                    id="wizard-purpose"
                    className="input"
                    value={allowedPurpose}
                    onChange={(e) => setAllowedPurpose(e.target.value)}
                  />
                </div>
                <label className="row" style={{ fontSize: "0.84rem", cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={autoDowngrade}
                    onChange={(e) => setAutoDowngrade(e.target.checked)}
                  />
                  Auto-downgrade simple prompts
                </label>
                <div className="row-between">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setWizardStep(1)}
                  >
                    ← Back
                  </button>
                  <button
                    type="submit"
                    className="btn btn-cyan"
                    disabled={busy || !agentId.trim()}
                  >
                    Save rules →
                  </button>
                </div>
              </form>
            )}

            {wizardStep === 3 && (
              <div className="stack">
                <div className="field">
                  <label htmlFor="wizard-proxy-url">Proxy base URL</label>
                  <div className="row" style={{ flexWrap: "nowrap" }}>
                    <input
                      id="wizard-proxy-url"
                      readOnly
                      className="input mono"
                      value={PROXY_BASE_URL}
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void copyText(PROXY_BASE_URL, "proxy URL")}
                    >
                      Copy
                    </button>
                  </div>
                </div>

                {!issuedSecret ? (
                  <button
                    type="button"
                    className="btn btn-lime"
                    disabled={busy || !selectedCredId}
                    onClick={() => void onIssueKey()}
                  >
                    <IconKey />
                    <span>Issue virtual key</span>
                  </button>
                ) : (
                  <div className="stack" style={{ gap: 8 }}>
                    <span style={{ fontSize: "0.8rem", color: "var(--neon-lime)" }}>
                      Copy once — shown only now:
                    </span>
                    <div className="code-block" style={{ padding: 10, fontSize: "0.78rem" }}>
                      {issuedSecret}
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void copyText(issuedSecret, "virtual key")}
                    >
                      Copy virtual key
                    </button>
                  </div>
                )}

                <div className="row-between" style={{ marginTop: 6 }}>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setWizardStep(2)}
                  >
                    ← Back
                  </button>
                  <button
                    type="button"
                    className="btn btn-cyan"
                    onClick={() => {
                      setWizardOpen(false);
                      navigate(`/agents/${encodeURIComponent(agentId.trim())}`);
                    }}
                  >
                    <IconConsole size={15} />
                    <span>Open Agent Pipeline →</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
