import { useCallback, useEffect, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import MetricCard from "@/components/MetricCard";
import SectionCard from "@/components/SectionCard";
import {
  API_BASE_URL,
  PROXY_BASE_URL,
  checkHealth,
  createCredential,
  getAgents,
  getAnalytics,
  getCalls,
  getProjections,
  getWorkbenchMode,
  issueVirtualKey,
  listCredentials,
  listVirtualKeys,
  resetDemo,
  resetPolicy,
  revokeVirtualKey,
  savePolicy,
  sendProxyTest,
  setWorkbenchMode,
  triggerDemoBatch,
  type AgentPolicy,
  type AnalyticsResponse,
  type CallRecord,
  type ProjectionsResponse,
  type StreamEvent,
  type UpstreamCredential,
  type VirtualKey,
} from "@/lib/api";

function usd(v: number, digits = 4): string {
  return `$${Number.isFinite(v) ? v.toFixed(digits) : "0.0000"}`;
}

const TOOLTIP_STYLE = {
  backgroundColor: "#0e121a",
  border: "1px solid rgba(255,255,255,0.14)",
  borderRadius: "8px",
  color: "#f1f5f9",
  fontSize: "12px",
};

export default function Console() {
  const [online, setOnline] = useState<boolean | null>(null);
  const [guardrailsOn, setGuardrailsOn] = useState(true);
  const [agents, setAgents] = useState<AgentPolicy[]>([]);
  const [calls, setCalls] = useState<CallRecord[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [projections, setProjections] = useState<ProjectionsResponse | null>(null);
  const [credentials, setCredentials] = useState<UpstreamCredential[]>([]);
  const [keys, setKeys] = useState<VirtualKey[]>([]);
  const [streamLogs, setStreamLogs] = useState<StreamEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Step 1: Credential
  const [credLabel, setCredLabel] = useState("Production key");
  const [provider, setProvider] = useState("openai");
  const [upstreamKey, setUpstreamKey] = useState("");

  // Step 2: Agent policy
  const [agentId, setAgentId] = useState("support-bot");
  const [budgetCap, setBudgetCap] = useState("10.00");
  const [rpmLimit, setRpmLimit] = useState("30");
  const [allowedPurpose, setAllowedPurpose] = useState("Customer support ticket triage");
  const [autoDowngrade, setAutoDowngrade] = useState(true);

  // Step 3: Virtual key & snippets
  const [selectedCredId, setSelectedCredId] = useState<number | "">("");
  const [issuedSecret, setIssuedSecret] = useState<string | null>(null);
  const [snippetTab, setSnippetTab] = useState<"python" | "curl">("python");

  // Proxy tester
  const [testModel, setTestModel] = useState("gpt-4o");
  const [testPrompt, setTestPrompt] = useState("Classify this customer support ticket urgency.");
  const [testResult, setTestResult] = useState<{
    status: number;
    elapsedMs: number;
    body: Record<string, unknown>;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const [isUp, mode, ags, cls, ana, proj, creds, vkeys] = await Promise.allSettled([
      checkHealth(),
      getWorkbenchMode(),
      getAgents(),
      getCalls(40),
      getAnalytics(),
      getProjections(),
      listCredentials(),
      listVirtualKeys(),
    ]);

    if (isUp.status === "fulfilled") setOnline(isUp.value);
    if (mode.status === "fulfilled") setGuardrailsOn(mode.value.enabled);
    if (ags.status === "fulfilled") setAgents(ags.value);
    if (cls.status === "fulfilled") setCalls(cls.value);
    if (ana.status === "fulfilled") setAnalytics(ana.value);
    if (proj.status === "fulfilled") setProjections(proj.value);
    if (creds.status === "fulfilled") {
      setCredentials(creds.value);
      if (creds.value.length > 0 && selectedCredId === "") {
        setSelectedCredId(creds.value[0].id);
      }
    }
    if (vkeys.status === "fulfilled") setKeys(vkeys.value);
  }, [selectedCredId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const es = new EventSource(`${API_BASE_URL}/api/stream`);
    es.onmessage = (msg) => {
      try {
        const evt = JSON.parse(msg.data) as StreamEvent;
        setStreamLogs((prev) => [evt, ...prev].slice(0, 30));
        if (evt.workbench_enabled !== undefined) {
          setGuardrailsOn(evt.workbench_enabled);
        }
      } catch {
        /* ignore keepalive */
      }
    };
    return () => es.close();
  }, []);

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(`Copied ${label}`);
      setTimeout(() => setNotice(null), 2000);
    } catch {
      setError(`Could not copy ${label}`);
    }
  };

  const onToggleGuardrails = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await setWorkbenchMode(!guardrailsOn);
      setGuardrailsOn(next.enabled);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to toggle guardrails");
    } finally {
      setBusy(false);
    }
  };

  const onSaveCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!upstreamKey.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const created = await createCredential({
        label: credLabel.trim() || `${provider} key`,
        provider,
        api_key: upstreamKey.trim(),
      });
      setUpstreamKey("");
      setSelectedCredId(created.id);
      setNotice(`Stored encrypted ${created.provider} key (${created.key_hint})`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to store key");
    } finally {
      setBusy(false);
    }
  };

  const onSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = agentId.trim();
    if (!cleanId) return;
    setBusy(true);
    setError(null);
    try {
      await savePolicy(cleanId, {
        is_paused: false,
        budget_limit_usd: Math.max(0.05, Number(budgetCap) || 10),
        rate_limit_rpm: Math.max(1, Number(rpmLimit) || 30),
        breaker_enabled: true,
        auto_downgrade: autoDowngrade,
        allowed_purpose: allowedPurpose.trim(),
      });
      setNotice(`Saved policy for ${cleanId}`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save policy");
    } finally {
      setBusy(false);
    }
  };

  const onIssueKey = async () => {
    if (!agentId.trim() || selectedCredId === "") return;
    setBusy(true);
    setError(null);
    try {
      const issued = await issueVirtualKey({
        agent_id: agentId.trim(),
        credential_id: Number(selectedCredId),
        label: `${agentId.trim()} proxy key`,
      });
      setIssuedSecret(issued.key);
      setNotice(`Issued virtual key for ${issued.agent_id}`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to issue virtual key");
    } finally {
      setBusy(false);
    }
  };

  const onRevokeKey = async (id: number) => {
    setBusy(true);
    setError(null);
    try {
      await revokeVirtualKey(id);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke key");
    } finally {
      setBusy(false);
    }
  };

  const onTogglePause = async (p: AgentPolicy) => {
    setBusy(true);
    setError(null);
    try {
      await savePolicy(p.agent_id, {
        is_paused: !p.is_paused,
        budget_limit_usd: p.budget_limit_usd,
        rate_limit_rpm: p.rate_limit_rpm,
        breaker_enabled: p.breaker_enabled,
        auto_downgrade: p.auto_downgrade,
        allowed_purpose: p.allowed_purpose || "",
      });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update agent");
    } finally {
      setBusy(false);
    }
  };

  const onResetBreaker = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      await resetPolicy(id);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset breaker");
    } finally {
      setBusy(false);
    }
  };

  const onRunProxyTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await sendProxyTest({
        agentId: agentId.trim() || "support-bot",
        apiKey: issuedSecret || "",
        model: testModel,
        prompt: testPrompt,
      });
      setTestResult(res);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Proxy request failed");
    } finally {
      setBusy(false);
    }
  };

  const activeKeyPlaceholder = issuedSecret || "bb_live_your_virtual_key";
  const curlSnippet = `curl ${PROXY_BASE_URL}/chat/completions \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${activeKeyPlaceholder}" \\
  -d '{"model":"${testModel}","messages":[{"role":"user","content":"${testPrompt.replace(/"/g, "'")}"}]}'`;

  const pythonSnippet = `from openai import OpenAI

client = OpenAI(
    base_url="${PROXY_BASE_URL}",
    api_key="${activeKeyPlaceholder}",
)
resp = client.chat.completions.create(
    model="${testModel}",
    messages=[{"role": "user", "content": "${testPrompt.replace(/"/g, "'")}"}],
)
print(resp.choices[0].message.content)`;

  const summary = analytics?.summary;
  const fleet = projections?.fleet;
  const seriesData = (analytics?.timeseries ?? []).slice(-30).map((pt, i) => ({
    name: pt.label || `#${i + 1}`,
    unprotected: Number(pt.cumulative_unprotected_usd.toFixed(4)),
    actual: Number(pt.cumulative_actual_usd.toFixed(4)),
  }));
  const budgetData = agents.map((a) => ({
    agent: a.agent_id,
    spend: Number((a.spend_usd || 0).toFixed(4)),
    cap: Number((a.budget_limit_usd || 0).toFixed(2)),
  }));

  return (
    <>
      <header className="row-between">
        <div>
          <h1>Gateway Console</h1>
          <p>
            Configure provider keys, set agent guardrails, copy your working proxy URL, and watch spend live.
          </p>
        </div>
        <div className="row">
          <span className={`pill ${online ? "pill-lime" : "pill-coral"}`}>
            {online === null ? "Checking API" : online ? "Gateway Online" : "API Offline"}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={guardrailsOn}
            disabled={busy}
            onClick={() => void onToggleGuardrails()}
            className={`btn ${guardrailsOn ? "btn-lime" : "btn-coral"}`}
          >
            {guardrailsOn ? "Guardrails: On" : "Guardrails: Off"}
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

      {/* Telemetry Metrics */}
      <section className="grid-4" aria-label="Live spend telemetry">
        <MetricCard
          label="Actual Billed"
          value={usd(summary?.total_spend_usd ?? 0)}
          sub={`Unprotected: ${usd(summary?.total_unprotected_usd ?? 0)}`}
          accent="cyan"
        />
        <MetricCard
          label="Net Saved"
          value={usd(summary?.total_saved_usd ?? 0)}
          sub={`${(summary?.savings_rate_pct ?? 0).toFixed(1)}% reduction`}
          accent="lime"
        />
        <MetricCard
          label="Projected 24h"
          value={fleet ? usd(fleet.projected_24h_usd, 2) : "$0.00"}
          sub={
            fleet && fleet.burn_rate_per_hour > 0
              ? `${usd(fleet.burn_rate_per_hour, 3)} / hr burn`
              : "Idle velocity"
          }
          accent="cyan"
        />
        <MetricCard
          label="Cap Runway"
          value={
            fleet && fleet.hours_to_cap_exhaustion !== null
              ? `${fleet.hours_to_cap_exhaustion.toFixed(1)}h`
              : "No active cap"
          }
          sub={`${agents.length} registered agents`}
          accent="coral"
        />
      </section>

      {/* 3-Step Proxy Setup */}
      <section className="grid-3" aria-label="Proxy setup workflow">
        <form onSubmit={(e) => void onSaveCredential(e)} className="card stack">
          <h3>1. Connect provider key</h3>
          <div className="field">
            <label htmlFor="cred-label">Label</label>
            <input
              id="cred-label"
              className="input"
              value={credLabel}
              onChange={(e) => setCredLabel(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="cred-provider">Provider</label>
            <select
              id="cred-provider"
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
            <label htmlFor="cred-key">Upstream API key</label>
            <input
              id="cred-key"
              type="password"
              className="input mono"
              placeholder="sk-... or gsk_..."
              value={upstreamKey}
              onChange={(e) => setUpstreamKey(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-cyan" disabled={busy || !upstreamKey.trim()}>
            Encrypt and store key
          </button>
        </form>

        <form onSubmit={(e) => void onSavePolicy(e)} className="card stack">
          <h3>2. Register agent and limits</h3>
          <div className="field">
            <label htmlFor="agent-id">Agent ID</label>
            <input
              id="agent-id"
              className="input mono"
              value={agentId}
              onChange={(e) => setAgentId(e.target.value)}
            />
          </div>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="field">
              <label htmlFor="budget-cap">Budget cap ($)</label>
              <input
                id="budget-cap"
                type="number"
                step="0.5"
                min="0.05"
                className="input mono"
                value={budgetCap}
                onChange={(e) => setBudgetCap(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="rpm-limit">RPM limit</label>
              <input
                id="rpm-limit"
                type="number"
                min="1"
                className="input mono"
                value={rpmLimit}
                onChange={(e) => setRpmLimit(e.target.value)}
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="allowed-purpose">Allowed purpose</label>
            <input
              id="allowed-purpose"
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
          <button type="submit" className="btn btn-cyan" disabled={busy || !agentId.trim()}>
            Save monitoring policy
          </button>
        </form>

        <div className="card stack">
          <h3>3. Get proxy URL and key</h3>
          <div className="field">
            <label htmlFor="proxy-url">Proxy base URL</label>
            <div className="row" style={{ flexWrap: "nowrap" }}>
              <input id="proxy-url" readOnly className="input mono" value={PROXY_BASE_URL} />
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void copyText(PROXY_BASE_URL, "proxy URL")}
              >
                Copy
              </button>
            </div>
          </div>
          <div className="field">
            <label htmlFor="cred-select">Backed by credential</label>
            <select
              id="cred-select"
              className="select"
              value={selectedCredId}
              onChange={(e) => setSelectedCredId(e.target.value ? Number(e.target.value) : "")}
            >
              {credentials.length === 0 ? (
                <option value="">Store a provider key in step 1</option>
              ) : (
                credentials.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label} ({c.provider} {c.key_hint})
                  </option>
                ))
              )}
            </select>
          </div>
          <button
            type="button"
            className="btn btn-lime"
            disabled={busy || credentials.length === 0 || !agentId.trim()}
            onClick={() => void onIssueKey()}
          >
            Issue virtual key
          </button>
          {issuedSecret && (
            <div className="stack" style={{ gap: 6 }}>
              <span style={{ fontSize: "0.78rem", color: "var(--neon-lime)" }}>
                Copy once — shown only now:
              </span>
              <div className="code-block" style={{ padding: 10, fontSize: "0.74rem" }}>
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
        </div>
      </section>

      {/* Connect Snippet */}
      <SectionCard
        title="Ready-to-run client snippet"
        right={
          <div className="row">
            <button
              type="button"
              className={`btn btn-sm${snippetTab === "python" ? " btn-cyan" : ""}`}
              onClick={() => setSnippetTab("python")}
            >
              Python
            </button>
            <button
              type="button"
              className={`btn btn-sm${snippetTab === "curl" ? " btn-cyan" : ""}`}
              onClick={() => setSnippetTab("curl")}
            >
              cURL
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                void copyText(snippetTab === "python" ? pythonSnippet : curlSnippet, "snippet")
              }
            >
              Copy
            </button>
          </div>
        }
      >
        <pre className="code-block">{snippetTab === "python" ? pythonSnippet : curlSnippet}</pre>
      </SectionCard>

      {/* Animated Charts */}
      <section className="grid-2">
        <SectionCard title="Counterfactual spend" subtitle="Unprotected baseline vs actual billed">
          {seriesData.length === 0 ? (
            <p style={{ fontSize: "0.85rem" }}>No call telemetry yet.</p>
          ) : (
            <div style={{ width: "100%", height: 240 }}>
              <ResponsiveContainer>
                <AreaChart data={seriesData}>
                  <defs>
                    <linearGradient id="gradUnprotected" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#fb7185" stopOpacity={0.38} />
                      <stop offset="95%" stopColor="#fb7185" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="gradActual" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#a3e635" stopOpacity={0.4} />
                      <stop offset="95%" stopColor="#a3e635" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#7c8aa0" }} />
                  <YAxis tick={{ fontSize: 11, fill: "#7c8aa0" }} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Area
                    type="monotone"
                    dataKey="unprotected"
                    name="Unprotected ($)"
                    stroke="#fb7185"
                    strokeWidth={2}
                    fill="url(#gradUnprotected)"
                    animationDuration={650}
                  />
                  <Area
                    type="monotone"
                    dataKey="actual"
                    name="Actual billed ($)"
                    stroke="#a3e635"
                    strokeWidth={2}
                    fill="url(#gradActual)"
                    animationDuration={650}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </SectionCard>

        <SectionCard title="Agent spend vs cap" subtitle="Budget utilization across registered agents">
          {budgetData.length === 0 ? (
            <p style={{ fontSize: "0.85rem" }}>No agents registered yet.</p>
          ) : (
            <div style={{ width: "100%", height: 240 }}>
              <ResponsiveContainer>
                <BarChart data={budgetData}>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
                  <XAxis dataKey="agent" tick={{ fontSize: 11, fill: "#7c8aa0" }} />
                  <YAxis tick={{ fontSize: 11, fill: "#7c8aa0" }} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Bar dataKey="spend" name="Spend ($)" fill="#22d3ee" radius={[4, 4, 0, 0]} animationDuration={650} />
                  <Bar dataKey="cap" name="Cap ($)" fill="#334155" radius={[4, 4, 0, 0]} animationDuration={650} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </SectionCard>
      </section>

      {/* Live Proxy Tester */}
      <SectionCard
        title="Live proxy tester"
        right={
          <div className="row">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setTestPrompt("Classify this customer support ticket urgency.")}
            >
              On-scope prompt
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setTestPrompt("Write a fantasy novel chapter about dragons.")}
            >
              Off-scope (403)
            </button>
          </div>
        }
      >
        <form onSubmit={(e) => void onRunProxyTest(e)} className="stack">
          <div className="grid-2">
            <div className="field">
              <label htmlFor="test-model">Model</label>
              <input
                id="test-model"
                className="input mono"
                value={testModel}
                onChange={(e) => setTestModel(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="test-prompt">Prompt</label>
              <input
                id="test-prompt"
                className="input"
                value={testPrompt}
                onChange={(e) => setTestPrompt(e.target.value)}
              />
            </div>
          </div>
          <div className="row">
            <button type="submit" className="btn btn-cyan" disabled={busy}>
              Send request
            </button>
            {testResult && (
              <span
                className={`pill ${
                  testResult.status >= 400 ? "pill-coral" : "pill-lime"
                } numeric mono`}
              >
                HTTP {testResult.status} ({testResult.elapsedMs} ms)
              </span>
            )}
          </div>
        </form>
        {testResult && (
          <pre className="code-block" style={{ maxHeight: 200 }}>
            {JSON.stringify(testResult.body, null, 2)}
          </pre>
        )}
      </SectionCard>

      {/* Virtual Keys & Registered Agents */}
      {keys.length > 0 && (
        <SectionCard title="Issued virtual keys">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Prefix</th>
                  <th>Agent</th>
                  <th>Provider</th>
                  <th>Status</th>
                  <th style={{ textAlign: "right" }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {keys.map((k) => (
                  <tr key={k.id}>
                    <td className="mono">{k.key_prefix}</td>
                    <td className="mono">{k.agent_id}</td>
                    <td>{k.provider || "—"}</td>
                    <td>
                      <span className={`pill ${k.revoked ? "pill-coral" : "pill-lime"}`}>
                        {k.revoked ? "Revoked" : "Active"}
                      </span>
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {!k.revoked && (
                        <button
                          type="button"
                          className="btn btn-sm btn-coral"
                          disabled={busy}
                          onClick={() => void onRevokeKey(k.id)}
                        >
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      <SectionCard
        title="Registered agents"
        right={
          <div className="row">
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void triggerDemoBatch("Instant")
                  .then(refresh)
                  .catch((e: Error) => setError(e.message))
                  .finally(() => setBusy(false));
              }}
            >
              Simulate 1 batch
            </button>
            <button
              type="button"
              className="btn btn-sm btn-coral"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void resetDemo()
                  .then(() => {
                    setNotice("Cleared demo agent data");
                    return refresh();
                  })
                  .catch((e: Error) => setError(e.message))
                  .finally(() => setBusy(false));
              }}
            >
              Clear demo data
            </button>
          </div>
        }
      >
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Agent</th>
                <th>Spend / Cap</th>
                <th>RPM</th>
                <th>Allowed purpose</th>
                <th>State</th>
                <th style={{ textAlign: "right" }}>Controls</th>
              </tr>
            </thead>
            <tbody>
              {agents.length === 0 ? (
                <tr>
                  <td colSpan={6} className="muted">
                    No agents registered yet.
                  </td>
                </tr>
              ) : (
                agents.map((a) => (
                  <tr key={a.agent_id}>
                    <td className="mono">{a.agent_id}</td>
                    <td className="numeric mono">
                      {usd(a.spend_usd || 0)} / ${a.budget_limit_usd.toFixed(2)}
                    </td>
                    <td className="numeric mono">{a.rate_limit_rpm}</td>
                    <td className="truncate" title={a.allowed_purpose}>
                      {a.allowed_purpose || "Unrestricted"}
                    </td>
                    <td>
                      <span
                        className={`pill ${
                          a.is_paused || a.circuit_tripped ? "pill-coral" : "pill-lime"
                        }`}
                      >
                        {a.is_paused
                          ? "Paused"
                          : a.circuit_tripped
                            ? "Tripped"
                            : "Armed"}
                      </span>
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
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={busy}
                          onClick={() => void onResetBreaker(a.agent_id)}
                        >
                          Reset
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </SectionCard>

      {/* Live SSE Stream & Recent Calls */}
      <section className="grid-2">
        <SectionCard title="Live firewall stream" subtitle="Real-time SSE events on /api/stream">
          <div className="log-feed" role="log" aria-live="polite">
            {streamLogs.length === 0 ? (
              <span className="muted">Waiting for events...</span>
            ) : (
              streamLogs.map((evt, idx) => (
                <div
                  key={`${evt.timestamp}-${idx}`}
                  style={{
                    color: evt.type === "blocked" ? "var(--neon-coral)" : "var(--neon-lime)",
                  }}
                >
                  {evt.log_line || `${evt.type}: ${evt.agent_id ?? ""} ${evt.reason ?? ""}`}
                </div>
              ))
            )}
          </div>
        </SectionCard>

        <SectionCard title="Recent intercepted calls">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Model</th>
                  <th>Outcome</th>
                  <th>Cost</th>
                </tr>
              </thead>
              <tbody>
                {calls.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="muted">
                      No calls logged yet.
                    </td>
                  </tr>
                ) : (
                  calls.slice(0, 12).map((c) => {
                    const is403 = c.is_blocked && c.block_reason?.includes("OFF_SCOPE");
                    return (
                      <tr key={c.id}>
                        <td className="mono">{c.agent_id}</td>
                        <td className="mono">{c.served_model || c.model}</td>
                        <td>
                          {c.is_blocked ? (
                            <span className="pill pill-coral" title={c.block_reason}>
                              {is403 ? "Blocked (403)" : "Blocked (429)"}
                            </span>
                          ) : (
                            <span className="numeric mono muted">
                              {c.tokens_in}/{c.tokens_out}
                            </span>
                          )}
                        </td>
                        <td className="numeric mono">
                          {c.is_blocked ? (
                            <span style={{ color: "var(--neon-lime)" }}>
                              Saved {usd(c.saved_usd)}
                            </span>
                          ) : (
                            usd(c.cost_usd)
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </SectionCard>
      </section>
    </>
  );
}
