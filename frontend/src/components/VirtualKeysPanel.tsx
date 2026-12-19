import { useEffect, useState } from "react";
import {
  createCredential,
  getCredentials,
  getVirtualKeys,
  issueVirtualKey,
  revokeVirtualKey,
  type Agent,
  type UpstreamCredential,
  type VirtualKey,
} from "@/lib/api";

export default function VirtualKeysPanel({ agents }: { agents: Agent[] }) {
  const [credentials, setCredentials] = useState<UpstreamCredential[]>([]);
  const [keys, setKeys] = useState<VirtualKey[]>([]);
  const [credLabel, setCredLabel] = useState("Prod OpenAI");
  const [provider, setProvider] = useState("openai");
  const [apiKey, setApiKey] = useState("");
  const [selectedAgent, setSelectedAgent] = useState("");
  const [selectedCredId, setSelectedCredId] = useState<number | "">("");
  const [issuedSecret, setIssuedSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadVault = async () => {
    try {
      const [creds, vkeys] = await Promise.all([getCredentials(), getVirtualKeys()]);
      setCredentials(creds);
      setKeys(vkeys);
      if (creds.length > 0 && selectedCredId === "") {
        setSelectedCredId(creds[0].id);
      }
      if (agents.length > 0 && !selectedAgent) {
        setSelectedAgent(agents[0].agent_id);
      }
    } catch {
      /* Vault endpoints optional if offline */
    }
  };

  useEffect(() => {
    void loadVault();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agents.length]);

  const onSaveCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const created = await createCredential({
        label: credLabel.trim() || `${provider} key`,
        provider,
        api_key: apiKey.trim(),
      });
      setApiKey("");
      setSelectedCredId(created.id);
      await loadVault();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save credential");
    } finally {
      setBusy(false);
    }
  };

  const onIssueKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const aid = selectedAgent || agents[0]?.agent_id;
    if (!aid || selectedCredId === "") return;
    setBusy(true);
    setError(null);
    try {
      const issued = await issueVirtualKey({
        agent_id: aid,
        credential_id: Number(selectedCredId),
      });
      setIssuedSecret(issued.key);
      await loadVault();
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
      await loadVault();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke key");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="virtual-keys-heading"
      className="space-y-6 rounded-card border border-hairline bg-surface p-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 id="virtual-keys-heading" className="text-[18px] font-semibold text-ink">
            Virtual keys &amp; upstream custody
          </h2>
          <p className="text-[13px] text-muted">
            Store encrypted provider keys server-side and issue{" "}
            <code className="font-mono text-ink">bb_live_...</code> tokens bound to one agent.
          </p>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-[13px] font-medium text-signal">
          {error}
        </p>
      )}

      {issuedSecret && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-signal/50 bg-paper p-3">
          <div className="min-w-0">
            <p className="text-[12px] font-medium text-signal">
              Copy this virtual key now (shown once)
            </p>
            <code className="mt-1 block break-all font-mono text-[13px] text-ink">
              {issuedSecret}
            </code>
          </div>
          <button
            type="button"
            onClick={() => setIssuedSecret(null)}
            className="min-h-[28px] rounded-md border border-hairline px-3 py-1 text-[12px] text-muted hover:text-ink"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <form onSubmit={(e) => void onSaveCredential(e)} className="space-y-3 rounded-lg bg-paper p-4">
          <p className="text-[13px] font-medium text-ink">1. Add encrypted upstream credential</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              type="text"
              aria-label="Credential label"
              placeholder="Label (e.g. Prod OpenAI)"
              value={credLabel}
              onChange={(e) => setCredLabel(e.target.value)}
              className="rounded-lg border border-hairline bg-surface px-3 py-2 text-[13px] text-ink"
            />
            <select
              aria-label="Upstream provider"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              className="rounded-lg border border-hairline bg-surface px-3 py-2 text-[13px] text-ink"
            >
              <option value="openai">OpenAI</option>
              <option value="anthropic">Anthropic</option>
              <option value="gemini">Google Gemini</option>
              <option value="groq">Groq</option>
            </select>
          </div>
          <div className="flex gap-2">
            <input
              type="password"
              aria-label="Upstream API key"
              placeholder="sk-... upstream API key"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-hairline bg-surface px-3 py-2 font-mono text-[13px] text-ink"
            />
            <button
              type="submit"
              disabled={busy || !apiKey.trim()}
              className="min-h-[36px] shrink-0 rounded-lg bg-ink px-4 py-2 text-[13px] font-medium text-surface disabled:opacity-40"
            >
              Store key
            </button>
          </div>
        </form>

        <form onSubmit={(e) => void onIssueKey(e)} className="space-y-3 rounded-lg bg-paper p-4">
          <p className="text-[13px] font-medium text-ink">2. Issue agent virtual key</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <select
              aria-label="Bind agent"
              value={selectedAgent || agents[0]?.agent_id || ""}
              onChange={(e) => setSelectedAgent(e.target.value)}
              className="rounded-lg border border-hairline bg-surface px-3 py-2 font-mono text-[13px] text-ink"
            >
              {agents.map((a) => (
                <option key={a.agent_id} value={a.agent_id}>
                  {a.agent_id}
                </option>
              ))}
            </select>
            <select
              aria-label="Use credential"
              value={selectedCredId}
              onChange={(e) => setSelectedCredId(Number(e.target.value))}
              className="rounded-lg border border-hairline bg-surface px-3 py-2 text-[13px] text-ink"
            >
              {credentials.length === 0 ? (
                <option value="">No credentials stored</option>
              ) : (
                credentials.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label} ({c.key_hint})
                  </option>
                ))
              )}
            </select>
          </div>
          <button
            type="submit"
            disabled={busy || credentials.length === 0 || agents.length === 0}
            className="min-h-[36px] rounded-lg bg-signal px-4 py-2 text-[13px] font-medium text-surface disabled:opacity-40"
          >
            Issue bb_live_ key
          </button>
        </form>
      </div>

      {keys.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-hairline">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-hairline bg-paper text-[12px] text-muted">
                <th className="px-3 py-2 font-medium">Prefix</th>
                <th className="px-3 py-2 font-medium">Bound agent</th>
                <th className="px-3 py-2 font-medium">Provider</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {keys.map((k) => (
                <tr key={k.id}>
                  <td className="px-3 py-2 font-mono text-ink">{k.key_prefix}</td>
                  <td className="px-3 py-2 font-mono text-ink">{k.agent_id}</td>
                  <td className="px-3 py-2 text-muted">{k.provider}</td>
                  <td className="px-3 py-2">
                    <span className={k.revoked ? "text-signal" : "text-ink"}>
                      {k.revoked ? "Revoked" : "Active"}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right">
                    {!k.revoked && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void onRevoke(k.id)}
                        className="min-h-[28px] rounded-md border border-signal px-2.5 py-1 text-[12px] text-signal hover:bg-signal/10 disabled:opacity-40"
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
      )}
    </section>
  );
}
