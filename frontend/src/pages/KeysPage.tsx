import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import SectionCard from "@/components/SectionCard";
import { IconKey } from "@/components/Icons";
import {
  createCredential,
  getAgents,
  issueVirtualKey,
  listCredentials,
  listVirtualKeys,
  revokeVirtualKey,
  type AgentPolicy,
  type UpstreamCredential,
  type VirtualKey,
} from "@/lib/api";

export default function KeysPage() {
  const [credentials, setCredentials] = useState<UpstreamCredential[]>([]);
  const [keys, setKeys] = useState<VirtualKey[]>([]);
  const [agents, setAgents] = useState<AgentPolicy[]>([]);

  const [label, setLabel] = useState("Production OpenAI");
  const [provider, setProvider] = useState("openai");
  const [apiKey, setApiKey] = useState("");

  const [issueAgentId, setIssueAgentId] = useState("");
  const [issueCredId, setIssueCredId] = useState<number | "">("");
  const [issuedSecret, setIssuedSecret] = useState<string | null>(null);
  const [issuedForAgent, setIssuedForAgent] = useState<string>("");
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [showRevoked, setShowRevoked] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const results = await Promise.allSettled([
      listCredentials(),
      listVirtualKeys(),
      getAgents(),
    ]);

    if (results[0].status === "fulfilled") {
      const creds = results[0].value;
      setCredentials(creds);
      if (creds.length > 0) setIssueCredId((prev) => prev || creds[0].id);
    }
    if (results[1].status === "fulfilled") setKeys(results[1].value);
    if (results[2].status === "fulfilled") {
      const list = results[2].value;
      setAgents(list);
      if (list.length > 0) setIssueAgentId((prev) => prev || list[0].agent_id);
    }

    const firstRejected = results.find(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );
    if (firstRejected) {
      const msg =
        firstRejected.reason instanceof Error
          ? firstRejected.reason.message
          : "Failed to load keys";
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

  const onAddCredential = async (e: FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const created = await createCredential({
        label: label.trim() || `${provider} key`,
        provider,
        api_key: apiKey.trim(),
      });
      setApiKey("");
      setIssueCredId(created.id);
      setNotice(`Stored encrypted ${created.provider} key (${created.key_hint}).`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to store provider key");
    } finally {
      setBusy(false);
    }
  };

  const onIssueKey = async (e: FormEvent) => {
    e.preventDefault();
    if (!issueAgentId.trim() || !issueCredId) return;
    setBusy(true);
    setError(null);
    try {
      const created = await issueVirtualKey({
        agent_id: issueAgentId.trim(),
        credential_id: Number(issueCredId),
        label: `${issueAgentId.trim()} key`,
      });
      setIssuedSecret(created.key);
      setIssuedForAgent(issueAgentId.trim());
      setCopiedSecret(false);
      setNotice(`Issued virtual key for ${issueAgentId.trim()}.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to issue virtual key");
    } finally {
      setBusy(false);
    }
  };

  const onRevoke = async (id: number) => {
    setBusy(true);
    setError(null);
    try {
      await revokeVirtualKey(id);
      setNotice("Virtual key revoked.");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke key");
    } finally {
      setBusy(false);
    }
  };

  const onRotate = async (k: VirtualKey) => {
    setBusy(true);
    setError(null);
    try {
      await revokeVirtualKey(k.id);
      const rotated = await issueVirtualKey({
        agent_id: k.agent_id,
        credential_id: k.credential_id,
        label: k.label || `${k.agent_id} key`,
      });
      setIssuedSecret(rotated.key);
      setIssuedForAgent(k.agent_id);
      setCopiedSecret(false);
      setNotice(`Rotated virtual key for ${k.agent_id} (previous key revoked).`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to rotate key");
    } finally {
      setBusy(false);
    }
  };

  const onDeletePermanently = async (id: number) => {
    setBusy(true);
    setError(null);
    try {
      await revokeVirtualKey(id, true);
      setConfirmDeleteId(null);
      setNotice("Revoked virtual key deleted permanently.");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete key");
    } finally {
      setBusy(false);
    }
  };

  const copySecret = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSecret(true);
      setNotice("Copied virtual key.");
    } catch {
      setError("Could not copy virtual key.");
    }
  };

  const visibleKeys = showRevoked ? keys : keys.filter((k) => !k.revoked);
  const revokedCount = keys.filter((k) => k.revoked).length;

  return (
    <>
      <header>
        <h1>API Keys</h1>
        <p>
          Encrypt upstream provider keys with Fernet and manage scoped <code className="mono">bb_live_...</code> virtual keys.
        </p>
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

      {/* 1. Connected Provider Keys */}
      <section className="grid-2">
        <SectionCard title="Connected provider keys">
          {credentials.length === 0 ? (
            <p style={{ fontSize: "0.86rem" }}>No provider keys stored yet.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Label</th>
                    <th>Provider</th>
                    <th>Key Hint</th>
                  </tr>
                </thead>
                <tbody>
                  {credentials.map((c) => (
                    <tr key={c.id}>
                      <td>{c.label}</td>
                      <td className="mono">{c.provider}</td>
                      <td className="mono muted">{c.key_hint}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>

        <SectionCard title="Add provider key">
          <form onSubmit={(e) => void onAddCredential(e)} className="stack">
            <div className="field">
              <label htmlFor="keys-label">Label</label>
              <input
                id="keys-label"
                className="input"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="keys-provider">Provider</label>
              <select
                id="keys-provider"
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
              <label htmlFor="keys-secret">Upstream API key</label>
              <input
                id="keys-secret"
                type="password"
                className="input mono"
                placeholder="sk-... or gsk_..."
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
            </div>
            <button
              type="submit"
              className="btn btn-cyan"
              disabled={busy || !apiKey.trim()}
            >
              Add provider key
            </button>
          </form>
        </SectionCard>
      </section>

      {/* 2. Issued Virtual Keys */}
      <SectionCard
        title="Issued virtual keys"
        right={
          <label className="row" style={{ fontSize: "0.82rem", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={showRevoked}
              onChange={(e) => {
                setShowRevoked(e.target.checked);
                setConfirmDeleteId(null);
              }}
            />
            <span>Show revoked ({revokedCount})</span>
          </label>
        }
      >
        <form
          onSubmit={(e) => void onIssueKey(e)}
          className="row"
          style={{
            marginBottom: 14,
            padding: "12px 14px",
            background: "var(--bg-elevated)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius-sm)",
          }}
        >
          <select
            aria-label="Select agent for new key"
            className="select mono"
            style={{ width: "auto", minWidth: 180 }}
            value={issueAgentId}
            onChange={(e) => setIssueAgentId(e.target.value)}
          >
            {agents.length === 0 ? (
              <option value="">Create an agent first</option>
            ) : (
              agents.map((a) => (
                <option key={a.agent_id} value={a.agent_id}>
                  {a.agent_id}
                </option>
              ))
            )}
          </select>

          <select
            aria-label="Select upstream credential"
            className="select"
            style={{ width: "auto", minWidth: 210 }}
            value={issueCredId}
            onChange={(e) =>
              setIssueCredId(e.target.value ? Number(e.target.value) : "")
            }
          >
            {credentials.length === 0 ? (
              <option value="">Add a provider key above</option>
            ) : (
              credentials.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label} ({c.provider})
                </option>
              ))
            )}
          </select>

          <button
            type="submit"
            className="btn btn-lime"
            disabled={busy || !issueAgentId || !issueCredId}
          >
            <IconKey />
            <span>Issue key</span>
          </button>
        </form>

        {issuedSecret && (
          <div
            role="status"
            className="stack"
            style={{
              marginBottom: 14,
              gap: 6,
              padding: "12px 14px",
              borderRadius: "var(--radius-sm)",
              border: "1px solid var(--border-lime)",
              background: "var(--neon-lime-soft)",
            }}
          >
            <div className="row-between">
              <span style={{ fontSize: "0.8rem", color: "var(--neon-lime)", fontWeight: 600 }}>
                Shown once — stored as a one-way hash
                {issuedForAgent ? ` (${issuedForAgent})` : ""}
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setIssuedSecret(null)}
              >
                Dismiss
              </button>
            </div>
            <div className="row" style={{ flexWrap: "nowrap" }}>
              <div className="code-block" style={{ padding: 10, fontSize: "0.78rem", flex: 1 }}>
                {issuedSecret}
              </div>
              <button
                type="button"
                className={`btn btn-sm${copiedSecret ? " btn-lime" : ""}`}
                onClick={() => void copySecret(issuedSecret)}
              >
                {copiedSecret ? "Copied ✓" : "Copy"}
              </button>
            </div>
          </div>
        )}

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
              {visibleKeys.length === 0 ? (
                <tr>
                  <td colSpan={5} className="muted">
                    {keys.length === 0
                      ? "No virtual keys issued yet."
                      : "No active virtual keys. Toggle \"Show revoked\" to inspect revoked keys."}
                  </td>
                </tr>
              ) : (
                visibleKeys.map((k) => (
                  <tr key={k.id}>
                    <td className="mono">{k.key_prefix}</td>
                    <td>
                      <Link
                        to={`/agents/${encodeURIComponent(k.agent_id)}`}
                        className="mono"
                        style={{ color: "var(--neon-cyan)" }}
                      >
                        {k.agent_id}
                      </Link>
                    </td>
                    <td>{k.provider || "—"}</td>
                    <td>
                      <span className={`pill ${k.revoked ? "pill-coral" : "pill-lime"}`}>
                        {k.revoked ? "❚❚ Revoked" : "● Active"}
                      </span>
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {!k.revoked ? (
                        <div className="row" style={{ justifyContent: "flex-end", gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={busy}
                            onClick={() => void onRotate(k)}
                          >
                            Rotate
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-coral"
                            disabled={busy}
                            onClick={() => void onRevoke(k.id)}
                          >
                            Revoke
                          </button>
                        </div>
                      ) : confirmDeleteId === k.id ? (
                        <div className="row" style={{ justifyContent: "flex-end", gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-sm btn-coral"
                            disabled={busy}
                            onClick={() => void onDeletePermanently(k.id)}
                          >
                            Confirm delete
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={busy}
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={busy}
                          onClick={() => setConfirmDeleteId(k.id)}
                        >
                          Delete permanently
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </SectionCard>
    </>
  );
}
