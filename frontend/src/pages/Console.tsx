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

  // Step 1: Credential form
  const [credLabel, setCredLabel] = useState("Production key");
  const [provider, setProvider] = useState("openai");
  const [upstreamKey, setUpstreamKey] = useState("");

  // Step 2: Agent policy form
  const [agentId, setAgentId] = useState("support-bot");
  const [budgetCap, setBudgetCap] = useState("10.00");
  const [rpmLimit, setRpmLimit] = useState("30");
  const [allowedPurpose, setAllowedPurpose] = useState("Customer support ticket triage");
  const [autoDowngrade, setAutoDowngrade] = useState(true);

  // Step 3: Issued virtual key
  const [selectedCredId, setSelectedCredId] = useState<number | "">("");
  const [issuedSecret, setIssuedSecret] = useState<string | null>(null);
  const [snippetTab, setSnippetTab] = useState<"curl" | "python">("python");

  // Live proxy tester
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
        /* ignore malformed ping */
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
      setError(err instanceof Error ? err.message : "Failed to save agent policy");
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
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Console</h1>
          <p>
            Configure provider keys, agent guardrails, copy your working proxy URL, and monitor spend live.
          </p>
        </div>
        <div className="row">
          <span className="mono muted" style={{ fontSize: "0.8125rem" }}>
            Backend: {online === null ? "Checking" : online ? "Connected" : "Offline"}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={guardrailsOn}
            disabled={busy}
            onClick={() => void onToggleGuardrails()}
            className={`btn ${guardrailsOn ? "btn-primary" : "btn-signal"}`}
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

      {/* Guided 3-Step Proxy Setup */}
      <section className="grid-3" aria-label="Proxy setup workflow">
        <form onSubmit={(e) => void onSaveCredential(e)} className="panel stack">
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
          <button type="submit" className="btn btn-primary" disabled={busy || !upstreamKey.trim()}>
            Encrypt and store key
          </button>
        </form>

        <form onSubmit={(e) => void onSavePolicy(e)} className="panel stack">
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
          <div className="grid-2" style={{ gap: "10px" }}>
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
              placeholder="What this agent may do"
              value={allowedPurpose}
              onChange={(e) => setAllowedPurpose(e.target.value)}
            />
          </div>
          <label className="row" style={{ fontSize: "0.875rem", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={autoDowngrade}
              onChange={(e) => setAutoDowngrade(e.target.checked)}
            />
            Auto-downgrade simple prompts
          </label>
          <button type="submit" className="btn btn-primary" disabled={busy || !agentId.trim()}>
            Save monitoring policy
          </button>
        </form>

        <div className="panel stack">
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
            className="btn btn-signal"
            disabled={busy || credentials.length === 0 || !agentId.trim()}
            onClick={() => void onIssueKey()}
          >
            Issue virtual key
          </button>
          {issuedSecret && (
            <div className="stack" style={{ gap: "6px" }}>
              <span style={{ fontSize: "0.8rem", color: "var(--signal)", fontWeight: 500 }}>
                Copy once — shown only now:
              </span>
              <div className="code-block" style={{ padding: "10px", fontSize: "0.75rem" }}>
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

      {/* Drop-in code snippet */}
      <section className="panel stack">
        <div className="row-between">
          <h2>Connect your app</h2>
          <div className="row">
            <button
              type="button"
              className={`btn btn-sm${snippetTab === "python" ? " btn-primary" : ""}`}
              onClick={() => setSnippetTab("python")}
            >
              Python
            </button>
            <button
              type="button"
              className={`btn btn-sm${snippetTab === "curl" ? " btn-primary" : ""}`}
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
              Copy snippet
            </button>
          </div>
        </div>
        <pre className="code-block">{snippetTab === "python" ? pythonSnippet : curlSnippet}</pre>
      </section>

      {/* Live Spend & Runway */}
      <section className="grid-4" aria-label="Live spend summary">
        <div className="stat">
          <div className="stat-label">Actual billed</div>
          <div className="stat-value numeric">{usd(summary?.total_spend_usd ?? 0)}</div>
        </div>
        <div className="stat">
          <div className="stat-label">Net saved</div>
          <div className="stat-value numeric signal">
            {usd(summary?.total_saved_usd ?? 0)} ({(summary?.savings_rate_pct ?? 0).toFixed(1)}%)
          </div>
        </div>
        <div className="stat">
          <div className="stat-label">Projected 24h</div>
          <div className="stat-value numeric">
            {fleet ? usd(fleet.projected_24h_usd, 2) : "$0.00"}
          </div>
        </div>
        <div className="stat">
          <div className="stat-label">Hours to cap</div>
          <div className="stat-value numeric">
            {fleet && fleet.hours_to_cap_exhaustion !== null
              ? `${fleet.hours_to_cap_exhaustion.toFixed(1)}h`
              : "None"}
          </div>
        </div>
      </section>

      {/* Charts */}
      <section className="grid-2">
        <div className="panel">
          <div className="panel-head">
            <h3>Unprotected vs actual spend</h3>
            <span className="muted" style={{ fontSize: "0.8rem" }}>
              Cumulative USD
            </span>
          </div>
          {seriesData.length === 0 ? (
            <p style={{ fontSize: "0.875rem" }}>No call telemetry yet.</p>
          ) : (
            <div style={{ width: "100%", height: 240 }}>
              <ResponsiveContainer>
                <AreaChart data={seriesData}>
                  <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#5e5c56" }} />
                  <YAxis tick={{ fontSize: 11, fill: "#5e5c56" }} />
                  <Tooltip />
                  <Area
                    type="monotone"
                    dataKey="unprotected"
                    name="Unprotected"
                    stroke="#c83e26"
                    fill="#f9ebe8"
                  />
                  <Area
                    type="monotone"
                    dataKey="actual"
                    name="Actual billed"
                    stroke="#171715"
                    fill="#eeebe4"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="panel">
          <div className="panel-head">
            <h3>Agent spend vs budget cap</h3>
            <span className="muted" style={{ fontSize: "0.8rem" }}>
              USD per agent
            </span>
          </div>
          {budgetData.length === 0 ? (
            <p style={{ fontSize: "0.875rem" }}>No agents registered yet.</p>
          ) : (
            <div style={{ width: "100%", height: 240 }}>
              <ResponsiveContainer>
                <BarChart data={budgetData}>
                  <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" />
                  <XAxis dataKey="agent" tick={{ fontSize: 11, fill: "#5e5c56" }} />
                  <YAxis tick={{ fontSize: 11, fill: "#5e5c56" }} />
                  <Tooltip />
                  <Bar dataKey="spend" name="Spend ($)" fill="#171715" />
                  <Bar dataKey="cap" name="Cap ($)" fill="#c8c4b8" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </section>

      {/* Live Proxy Tester */}
      <section className="panel stack">
        <div className="row-between">
          <h2>Test your proxy live</h2>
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
        </div>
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
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Send request
            </button>
            {testResult && (
              <span
                className={`tag ${
                  testResult.status >= 400 ? "tag-signal" : "tag-ok"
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
      </section>

      {/* Active Virtual Keys */}
      {keys.length > 0 && (
        <section className="stack">
          <h2>Virtual keys</h2>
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
                      <span className={`tag ${k.revoked ? "tag-signal" : "tag-ok"}`}>
                        {k.revoked ? "Revoked" : "Active"}
                      </span>
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {!k.revoked && (
                        <button
                          type="button"
                          className="btn btn-sm"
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
        </section>
      )}

      {/* Agent Policies */}
      <section className="stack">
        <h2>Registered agents</h2>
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
                    No agents registered yet. Save a policy in step 2 above.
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
                        className={`tag ${
                          a.is_paused || a.circuit_tripped ? "tag-signal" : "tag-ok"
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
      </section>

      {/* Live SSE Log + Call Log */}
      <section className="grid-2">
        <div className="panel stack">
          <h3>Live firewall stream</h3>
          <div className="log-feed" role="log" aria-live="polite">
            {streamLogs.length === 0 ? (
              <span className="muted">Waiting for events on /api/stream</span>
            ) : (
              streamLogs.map((evt, idx) => (
                <div
                  key={`${evt.timestamp}-${idx}`}
                  style={{
                    color: evt.type === "blocked" ? "var(--signal)" : "var(--ink)",
                  }}
                >
                  {evt.log_line || `${evt.type}: ${evt.agent_id ?? ""} ${evt.reason ?? ""}`}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="panel stack">
          <div className="row-between">
            <h3>Offline simulator</h3>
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
                Run 1 batch
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void resetDemo()
                    .then(refresh)
                    .catch((e: Error) => setError(e.message))
                    .finally(() => setBusy(false));
                }}
              >
                Reset demo
              </button>
            </div>
          </div>
          <p style={{ fontSize: "0.875rem" }}>
            Generates synthetic agent traffic so you can inspect blocking, downgrades, and savings curves without real API keys.
          </p>
        </div>
      </section>

      <section className="stack">
        <h2>Recent calls</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Agent</th>
                <th>Model</th>
                <th>Prompt</th>
                <th>Outcome</th>
                <th>Cost</th>
              </tr>
            </thead>
            <tbody>
              {calls.length === 0 ? (
                <tr>
                  <td colSpan={5} className="muted">
                    No calls logged yet.
                  </td>
                </tr>
              ) : (
                calls.slice(0, 20).map((c) => {
                  const is403 = c.is_blocked && c.block_reason?.includes("OFF_SCOPE");
                  return (
                    <tr key={c.id}>
                      <td className="mono">{c.agent_id}</td>
                      <td className="mono">{c.served_model || c.model}</td>
                      <td className="truncate" title={c.prompt}>
                        {c.prompt}
                      </td>
                      <td>
                        {c.is_blocked ? (
                          <span className="tag tag-signal" title={c.block_reason}>
                            {is403 ? "Blocked (403)" : "Blocked (429)"}
                          </span>
                        ) : (
                          <span className="numeric mono muted">
                            {c.tokens_in} / {c.tokens_out}
                          </span>
                        )}
                      </td>
                      <td className="numeric mono">
                        {c.is_blocked ? (
                          <span style={{ color: "var(--signal)" }}>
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
      </section>
    </div>
  );
}
