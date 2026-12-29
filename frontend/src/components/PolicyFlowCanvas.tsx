import { useEffect, useState, useMemo, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  IconAudit,
  IconConsole,
  IconDownload,
  IconKey,
  IconOverview,
  IconPlay,
  IconPower,
} from "@/components/Icons";
import {
  PROXY_BASE_URL,
  resetPolicy,
  savePolicy,
  type AgentPolicy,
  type UpstreamCredential,
  type VirtualKey,
} from "@/lib/api";

type NodeTone = "active" | "paused" | "tripped" | "off";

type PolicyNodeData = {
  idKey: string;
  title: string;
  summary: string;
  tone: NodeTone;
  icon: ReactNode;
  selected?: boolean;
  progressPct?: number;
  hasLeft?: boolean;
  hasRight?: boolean;
};

type PolicyFlowCanvasProps = {
  agent: AgentPolicy;
  agentKeys: VirtualKey[];
  credentials: UpstreamCredential[];
  onUpdated: () => Promise<void>;
};

function toneColor(tone: NodeTone): string {
  if (tone === "tripped") return "var(--neon-coral)";
  if (tone === "paused") return "var(--neon-amber)";
  if (tone === "off") return "var(--ink-muted)";
  return "var(--neon-lime)";
}

function PolicyNodeCard({ data }: NodeProps<Node<PolicyNodeData>>) {
  const accent = toneColor(data.tone);
  return (
    <div
      style={{
        width: 196,
        background: "var(--surface)",
        border: `1px solid ${data.selected ? "var(--neon-cyan)" : "var(--border-strong)"}`,
        borderRadius: "var(--radius)",
        boxShadow: "var(--shadow-card)",
        overflow: "hidden",
        color: "var(--ink)",
        cursor: "pointer",
      }}
    >
      <div style={{ height: 4, background: accent }} />
      {data.hasLeft !== false && (
        <Handle
          type="target"
          position={Position.Left}
          style={{
            width: 8,
            height: 8,
            background: "var(--neon-cyan)",
            border: "1px solid var(--surface)",
          }}
        />
      )}
      <div style={{ padding: "10px 12px", display: "grid", gap: 6 }}>
        <div className="row" style={{ gap: 7, flexWrap: "nowrap" }}>
          <span style={{ color: accent, display: "inline-flex" }}>{data.icon}</span>
          <span
            style={{
              fontSize: "0.82rem",
              fontWeight: 600,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {data.title}
          </span>
        </div>
        <div
          className="mono muted"
          style={{
            fontSize: "0.74rem",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
          title={data.summary}
        >
          {data.summary}
        </div>
        {typeof data.progressPct === "number" && (
          <div
            style={{
              height: 5,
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
                transform: `scaleX(${Math.max(data.progressPct > 0 ? 0.03 : 0, Math.min(1, data.progressPct / 100))})`,
                transformOrigin: "left",
                background: accent,
                transition: "transform 200ms ease",
              }}
            />
          </div>
        )}
      </div>
      {data.hasRight !== false && (
        <Handle
          type="source"
          position={Position.Right}
          style={{
            width: 8,
            height: 8,
            background: "var(--neon-cyan)",
            border: "1px solid var(--surface)",
          }}
        />
      )}
    </div>
  );
}

const NODE_TYPES = { policyNode: PolicyNodeCard };

export default function PolicyFlowCanvas({
  agent,
  agentKeys,
  credentials,
  onUpdated,
}: PolicyFlowCanvasProps) {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState(false);
  const [copiedMsg, setCopiedMsg] = useState<string | null>(null);

  // Editable node form states synced from agent
  const [purposeDraft, setPurposeDraft] = useState(agent.allowed_purpose || "");
  const [budgetDraft, setBudgetDraft] = useState(String(agent.budget_limit_usd ?? 5));
  const [rpmDraft, setRpmDraft] = useState(String(agent.rate_limit_rpm ?? 30));
  const [breakerDraft, setBreakerDraft] = useState(Boolean(agent.breaker_enabled));
  const [downgradeDraft, setDowngradeDraft] = useState(Boolean(agent.auto_downgrade));

  useEffect(() => {
    setPurposeDraft(agent.allowed_purpose || "");
    setBudgetDraft(String(agent.budget_limit_usd ?? 5));
    setRpmDraft(String(agent.rate_limit_rpm ?? 30));
    setBreakerDraft(Boolean(agent.breaker_enabled));
    setDowngradeDraft(Boolean(agent.auto_downgrade));
  }, [agent]);

  const activeKey = agentKeys.find((k) => !k.revoked) ?? agentKeys[0];
  const matchedCred = activeKey
    ? credentials.find((c) => c.id === activeKey.credential_id)
    : undefined;

  const spend = Number(agent.spend_usd ?? 0);
  const cap = Number(agent.budget_limit_usd ?? 0);
  const capPct = cap > 0 ? Math.min(100, (spend / cap) * 100) : 0;

  const globalTone: NodeTone = agent.circuit_tripped
    ? "tripped"
    : agent.is_paused || agent.enforcement_mode === "shadow"
      ? "paused"
      : "active";

  const nodes = useMemo<Node<PolicyNodeData>[]>(() => {
    const items: Array<{
      id: string;
      x: number;
      y: number;
      data: PolicyNodeData;
    }> = [
      {
        id: "agent-source",
        x: 0,
        y: 16,
        data: {
          idKey: "agent-source",
          title: "Your Agent",
          summary: activeKey ? `${activeKey.key_prefix}...` : "No active key",
          tone: activeKey ? "active" : "off",
          icon: <IconKey size={15} />,
          selected: selectedNodeId === "agent-source",
          hasLeft: false,
          hasRight: true,
        },
      },
      {
        id: "kill-switch",
        x: 230,
        y: 16,
        data: {
          idKey: "kill-switch",
          title: "Kill Switch",
          summary: `${
            agent.circuit_tripped
              ? "▲ Tripped"
              : agent.is_paused
                ? "❚❚ Paused"
                : "● Armed"
          }${agent.enforcement_mode === "shadow" ? " · ⊘ Shadow" : ""}`,
          tone: globalTone,
          icon: <IconPower size={15} />,
          selected: selectedNodeId === "kill-switch",
        },
      },
      {
        id: "purpose-guard",
        x: 460,
        y: 16,
        data: {
          idKey: "purpose-guard",
          title: "Purpose Guard (403)",
          summary: agent.allowed_purpose || "Unrestricted",
          tone: agent.allowed_purpose ? "active" : "off",
          icon: <IconAudit size={15} />,
          selected: selectedNodeId === "purpose-guard",
        },
      },
      {
        id: "loop-breaker",
        x: 690,
        y: 16,
        data: {
          idKey: "loop-breaker",
          title: "Loop Breaker (429)",
          summary: agent.breaker_enabled ? "Active · 4th repeat" : "Off",
          tone: agent.breaker_enabled ? "active" : "off",
          icon: <IconPlay size={15} />,
          selected: selectedNodeId === "loop-breaker",
        },
      },
      {
        id: "budget-cap",
        x: 115,
        y: 150,
        data: {
          idKey: "budget-cap",
          title: "Budget & RPM Cap",
          summary: `$${spend.toFixed(2)} / $${cap.toFixed(2)} · ${agent.rate_limit_rpm} RPM`,
          tone: agent.circuit_tripped || capPct >= 100 ? "tripped" : capPct >= 80 ? "paused" : "active",
          progressPct: capPct,
          icon: <IconOverview size={15} />,
          selected: selectedNodeId === "budget-cap",
        },
      },
      {
        id: "auto-downgrade",
        x: 345,
        y: 150,
        data: {
          idKey: "auto-downgrade",
          title: "Fast-Path Downgrade",
          summary: agent.auto_downgrade ? "On (economy tier)" : "Off",
          tone: agent.auto_downgrade ? "active" : "off",
          icon: <IconDownload size={15} />,
          selected: selectedNodeId === "auto-downgrade",
        },
      },
      {
        id: "llm-provider",
        x: 575,
        y: 150,
        data: {
          idKey: "llm-provider",
          title: "LLM Provider",
          summary: matchedCred
            ? `${matchedCred.provider} (${matchedCred.label})`
            : activeKey?.provider || "Upstream key",
          tone: activeKey ? "active" : "off",
          icon: <IconConsole size={15} />,
          selected: selectedNodeId === "llm-provider",
          hasLeft: true,
          hasRight: false,
        },
      },
    ];

    return items.map((item) => ({
      id: item.id,
      type: "policyNode",
      position: { x: item.x, y: item.y },
      data: item.data,
      draggable: false,
    }));
  }, [agent, activeKey, matchedCred, spend, cap, capPct, globalTone, selectedNodeId]);

  const edges = useMemo<Edge[]>(() => {
    const stroke =
      globalTone === "tripped"
        ? "var(--neon-coral)"
        : globalTone === "paused"
          ? "var(--ink-muted)"
          : "var(--neon-cyan)";
    const dashed = globalTone === "paused";
    const pairs: Array<[string, string]> = [
      ["agent-source", "kill-switch"],
      ["kill-switch", "purpose-guard"],
      ["purpose-guard", "loop-breaker"],
      ["loop-breaker", "budget-cap"],
      ["budget-cap", "auto-downgrade"],
      ["auto-downgrade", "llm-provider"],
    ];

    return pairs.map(([source, target]) => ({
      id: `${source}->${target}`,
      source,
      target,
      type: "smoothstep",
      animated: !dashed && globalTone !== "tripped",
      style: {
        stroke,
        strokeWidth: 2,
        strokeDasharray: dashed ? "6 4" : undefined,
      },
    }));
  }, [globalTone]);

  const isDirty = useMemo(() => {
    if (selectedNodeId === "purpose-guard") {
      return purposeDraft.trim() !== (agent.allowed_purpose || "").trim();
    }
    if (selectedNodeId === "loop-breaker") {
      return breakerDraft !== Boolean(agent.breaker_enabled);
    }
    if (selectedNodeId === "budget-cap") {
      return (
        budgetDraft !== String(agent.budget_limit_usd ?? 5) ||
        rpmDraft !== String(agent.rate_limit_rpm ?? 30)
      );
    }
    if (selectedNodeId === "auto-downgrade") {
      return downgradeDraft !== Boolean(agent.auto_downgrade);
    }
    return false;
  }, [
    selectedNodeId,
    purposeDraft,
    breakerDraft,
    budgetDraft,
    rpmDraft,
    downgradeDraft,
    agent,
  ]);

  const persistPolicy = async (patch: Partial<AgentPolicy>) => {
    setBusy(true);
    setDrawerError(null);
    setSavedBanner(false);
    try {
      await savePolicy(agent.agent_id, {
        is_paused: patch.is_paused ?? agent.is_paused,
        budget_limit_usd: patch.budget_limit_usd ?? agent.budget_limit_usd,
        rate_limit_rpm: patch.rate_limit_rpm ?? agent.rate_limit_rpm,
        breaker_enabled: patch.breaker_enabled ?? agent.breaker_enabled,
        auto_downgrade: patch.auto_downgrade ?? agent.auto_downgrade,
        allowed_purpose: patch.allowed_purpose ?? agent.allowed_purpose,
        enforcement_mode: patch.enforcement_mode ?? agent.enforcement_mode ?? "enforce",
        fail_mode: patch.fail_mode ?? agent.fail_mode ?? "open",
      });
      await onUpdated();
      setSavedBanner(true);
      setTimeout(() => setSavedBanner(false), 2500);
    } catch (err) {
      setDrawerError(err instanceof Error ? err.message : "Failed to save node");
    } finally {
      setBusy(false);
    }
  };

  const onResetCircuit = async () => {
    setBusy(true);
    setDrawerError(null);
    setSavedBanner(false);
    try {
      await resetPolicy(agent.agent_id);
      await onUpdated();
      setSavedBanner(true);
      setTimeout(() => setSavedBanner(false), 2500);
    } catch (err) {
      setDrawerError(err instanceof Error ? err.message : "Failed to reset circuit");
    } finally {
      setBusy(false);
    }
  };

  const copySnippet = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMsg(`Copied ${label}`);
      setTimeout(() => setCopiedMsg(null), 2000);
    } catch {
      setDrawerError(`Failed to copy ${label}`);
    }
  };

  const keyPlaceholder = activeKey ? `${activeKey.key_prefix}...` : "bb_live_your_key";
  const pythonSnippet = `from openai import OpenAI

client = OpenAI(
    base_url="${PROXY_BASE_URL}",
    api_key="${keyPlaceholder}",
)
resp = client.chat.completions.create(
    model="gpt-4o",
    messages=[{"role": "user", "content": "Hello"}],
)`;

  return (
    <div className="stack" style={{ gap: 12 }}>
      <div
        className="card"
        style={{
          padding: 0,
          height: 340,
          overflow: "hidden",
          position: "relative",
        }}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          fitView
          fitViewOptions={{ padding: 0.14, maxZoom: 1 }}
          onNodeClick={(_evt, node) => {
            setDrawerError(null);
            setSelectedNodeId(node.id);
          }}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>

      <div className="muted" style={{ fontSize: "0.8rem" }}>
        Click any node in the pipeline above to inspect or edit its live policy rule.
      </div>

      {selectedNodeId && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Pipeline node inspector"
          style={{
            position: "fixed",
            inset: 0,
            background: "var(--backdrop)",
            display: "flex",
            justifyContent: "flex-end",
            zIndex: 70,
          }}
          onClick={() => setSelectedNodeId(null)}
        >
          <div
            style={{
              width: "min(440px, 100vw)",
              height: "100%",
              background: "var(--surface)",
              borderLeft: "1px solid var(--border-strong)",
              padding: 24,
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: 16,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="row-between">
              <div>
                <div className="metric-label">Pipeline Node</div>
                <h3 style={{ marginTop: 2 }}>
                  {nodes.find((n) => n.id === selectedNodeId)?.data.title}
                </h3>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setSelectedNodeId(null)}
              >
                Close
              </button>
            </div>

            {drawerError && (
              <div role="alert" className="alert-error">
                {drawerError}
              </div>
            )}
            {isDirty && !savedBanner && (
              <div
                role="status"
                style={{
                  padding: "8px 12px",
                  borderRadius: "var(--radius-sm)",
                  border: "1px solid var(--neon-amber)",
                  background: "rgba(251, 191, 36, 0.12)",
                  color: "var(--neon-amber)",
                  fontSize: "0.8rem",
                  fontWeight: 500,
                }}
              >
                Unsaved changes — click Save Node to apply
              </div>
            )}
            {savedBanner && (
              <div role="status" className="alert-ok">
                Saved ✓
              </div>
            )}
            {copiedMsg && (
              <div role="status" className="alert-ok">
                {copiedMsg}
              </div>
            )}

            {selectedNodeId === "agent-source" && (
              <div className="stack">
                <div className="field">
                  <label>Virtual key prefix</label>
                  <div className="input mono">
                    {activeKey ? `${activeKey.key_prefix}...` : "No active key issued"}
                  </div>
                </div>
                <div className="field">
                  <label>Proxy base URL</label>
                  <div className="row" style={{ flexWrap: "nowrap" }}>
                    <input readOnly className="input mono" value={PROXY_BASE_URL} />
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void copySnippet(PROXY_BASE_URL, "base_url")}
                    >
                      Copy base_url
                    </button>
                  </div>
                </div>
                <div className="field">
                  <label>Python SDK snippet</label>
                  <pre className="code-block" style={{ fontSize: "0.75rem" }}>
                    {pythonSnippet}
                  </pre>
                </div>
              </div>
            )}

            {selectedNodeId === "kill-switch" && (
              <div className="stack">
                <p style={{ fontSize: "0.86rem" }}>
                  Current state:{" "}
                  <strong style={{ color: "var(--ink)" }}>
                    {agent.circuit_tripped
                      ? "Tripped"
                      : agent.is_paused
                        ? "Paused"
                        : "Armed"}
                  </strong>
                </p>
                <div className="row">
                  <button
                    type="button"
                    className={`btn ${agent.is_paused ? "btn-lime" : "btn-coral"}`}
                    disabled={busy}
                    onClick={() => void persistPolicy({ is_paused: !agent.is_paused })}
                  >
                    {agent.is_paused ? "Resume Agent" : "Pause Agent"}
                  </button>
                  {agent.circuit_tripped && (
                    <button
                      type="button"
                      className="btn btn-cyan"
                      disabled={busy}
                      onClick={() => void onResetCircuit()}
                    >
                      Reset Tripped Circuit
                    </button>
                  )}
                </div>

                <div className="field" style={{ marginTop: 6 }}>
                  <label>Enforcement mode</label>
                  <div className="row" role="group" aria-label="Enforcement mode">
                    <button
                      type="button"
                      className={`btn btn-sm${(agent.enforcement_mode ?? "enforce") === "enforce" ? " btn-cyan" : ""}`}
                      disabled={busy}
                      onClick={() => void persistPolicy({ enforcement_mode: "enforce" })}
                    >
                      Enforce
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm${agent.enforcement_mode === "shadow" ? " btn-cyan" : ""}`}
                      disabled={busy}
                      onClick={() => void persistPolicy({ enforcement_mode: "shadow" })}
                    >
                      Shadow
                    </button>
                  </div>
                  <span className="muted" style={{ fontSize: "0.76rem" }}>
                    Shadow logs WOULD BLOCK decisions without blocking live traffic.
                  </span>
                </div>

                <div className="field">
                  <label htmlFor="node-fail-mode">Proxy failure behavior (fail_mode)</label>
                  <select
                    id="node-fail-mode"
                    className="select"
                    disabled={busy}
                    value={agent.fail_mode ?? "open"}
                    onChange={(e) =>
                      void persistPolicy({
                        fail_mode: e.target.value === "closed" ? "closed" : "open",
                      })
                    }
                  >
                    <option value="open">Fail Open</option>
                    <option value="closed">Fail Closed</option>
                  </select>
                  <span className="muted" style={{ fontSize: "0.76rem" }}>
                    Open = bypass on proxy error; Closed = return 503 to protect budget
                  </span>
                </div>
              </div>
            )}

            {selectedNodeId === "purpose-guard" && (
              <div className="stack">
                <div className="field">
                  <label htmlFor="node-purpose-input">Allowed purpose</label>
                  <textarea
                    id="node-purpose-input"
                    rows={4}
                    className="input"
                    style={{ minHeight: 96, resize: "vertical" }}
                    value={purposeDraft}
                    onChange={(e) => setPurposeDraft(e.target.value)}
                    placeholder="e.g. Customer support ticket triage"
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-cyan"
                  disabled={busy}
                  onClick={() =>
                    void persistPolicy({ allowed_purpose: purposeDraft.trim() })
                  }
                >
                  Save Node
                </button>
              </div>
            )}

            {selectedNodeId === "loop-breaker" && (
              <div className="stack">
                <p style={{ fontSize: "0.86rem" }}>
                  Blocks exact repeat prompts on the 4th call within 5 minutes and semantic duplicates above 0.92 cosine similarity with HTTP 429.
                </p>
                <label className="row" style={{ cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={breakerDraft}
                    onChange={(e) => setBreakerDraft(e.target.checked)}
                  />
                  <span>Enable loop circuit breaker</span>
                </label>
                <button
                  type="button"
                  className="btn btn-cyan"
                  disabled={busy}
                  onClick={() => void persistPolicy({ breaker_enabled: breakerDraft })}
                >
                  Save Node
                </button>
              </div>
            )}

            {selectedNodeId === "budget-cap" && (
              <div className="stack">
                <div className="field">
                  <label htmlFor="node-budget-cap">Budget cap ($ USD)</label>
                  <input
                    id="node-budget-cap"
                    type="number"
                    step="0.01"
                    min="0.01"
                    className="input mono"
                    value={budgetDraft}
                    onChange={(e) => setBudgetDraft(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="node-rpm-limit">RPM limit</label>
                  <input
                    id="node-rpm-limit"
                    type="number"
                    min="1"
                    className="input mono"
                    value={rpmDraft}
                    onChange={(e) => setRpmDraft(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-cyan"
                  disabled={busy}
                  onClick={() =>
                    void persistPolicy({
                      budget_limit_usd: Number(budgetDraft) || agent.budget_limit_usd,
                      rate_limit_rpm: Number(rpmDraft) || agent.rate_limit_rpm,
                    })
                  }
                >
                  Save Node
                </button>
              </div>
            )}

            {selectedNodeId === "auto-downgrade" && (
              <div className="stack">
                <p style={{ fontSize: "0.86rem" }}>
                  Routes simple prompts to economy models (e.g. gpt-4o-mini, claude-3-5-haiku, gemini-3.5-flash-lite, llama-3.1-8b-instant) and retries frontier on JSON/tool validation failures.
                </p>
                <label className="row" style={{ cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={downgradeDraft}
                    onChange={(e) => setDowngradeDraft(e.target.checked)}
                  />
                  <span>Enable complexity auto-downgrade</span>
                </label>
                <button
                  type="button"
                  className="btn btn-cyan"
                  disabled={busy}
                  onClick={() => void persistPolicy({ auto_downgrade: downgradeDraft })}
                >
                  Save Node
                </button>
              </div>
            )}

            {selectedNodeId === "llm-provider" && (
              <div className="stack">
                <div className="field">
                  <label>Connected upstream credential</label>
                  <div className="input">
                    {matchedCred
                      ? `${matchedCred.label} (${matchedCred.provider} ${matchedCred.key_hint})`
                      : "Manage upstream keys on the API Keys page"}
                  </div>
                </div>
                <Link to="/keys" className="btn btn-cyan">
                  <IconKey />
                  <span>Manage API Keys →</span>
                </Link>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
