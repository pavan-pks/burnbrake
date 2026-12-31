import { useMemo, useState } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { GovernanceResponse } from "@/lib/api";

type GovNodeTone = "idle" | "active" | "amber" | "green" | "red";

type GovNodeData = {
  title: string;
  line1: string;
  line2?: string;
  badge?: string;
  tone: GovNodeTone;
  dimmed: boolean;
  pulse?: boolean;
  selected?: boolean;
  hasLeft?: boolean;
  hasRight?: boolean;
};

type GovernanceGraphCanvasProps = {
  agentId: string;
  auditDone: boolean;
  auditMs?: number;
  govResult: GovernanceResponse | null;
  running: boolean;
};

function toneAccent(tone: GovNodeTone): string {
  if (tone === "green") return "var(--neon-lime)";
  if (tone === "amber") return "var(--neon-amber)";
  if (tone === "red") return "var(--neon-coral)";
  if (tone === "active") return "var(--neon-cyan)";
  return "var(--border-strong)";
}

function GovNodeCard({ data }: NodeProps<Node<GovNodeData>>) {
  const accent = toneAccent(data.tone);
  return (
    <div
      style={{
        width: 174,
        background: "var(--surface)",
        border: `1px solid ${data.selected ? "var(--neon-cyan)" : data.tone === "idle" ? "var(--border-strong)" : accent}`,
        borderRadius: "var(--radius)",
        boxShadow: data.pulse ? `0 0 0 2px ${accent}` : "var(--shadow-card)",
        opacity: data.dimmed ? 0.25 : 1,
        transition: "opacity 180ms ease, border-color 180ms ease",
        color: "var(--ink)",
        cursor: "pointer",
        overflow: "hidden",
      }}
    >
      {data.hasLeft !== false && (
        <Handle type="target" position={Position.Left} style={{ background: accent, border: "none", width: 7, height: 7 }} />
      )}
      <div style={{ height: 3, background: accent }} />
      <div style={{ padding: "8px 10px", display: "grid", gap: 4 }}>
        <div className="row-between" style={{ gap: 6 }}>
          <strong style={{ fontSize: "0.76rem", lineHeight: 1.2 }}>{data.title}</strong>
          {data.badge && (
            <span
              className="mono numeric"
              style={{
                fontSize: "0.64rem",
                padding: "1px 5px",
                borderRadius: 4,
                border: `1px solid ${accent}`,
                color: accent,
                whiteSpace: "nowrap",
              }}
            >
              {data.badge}
            </span>
          )}
        </div>
        <span className="mono numeric" style={{ fontSize: "0.69rem", lineHeight: 1.25, color: "var(--ink-secondary)" }}>
          {data.line1}
        </span>
        {data.line2 && (
          <span className="mono muted numeric" style={{ fontSize: "0.65rem", lineHeight: 1.2 }}>
            {data.line2}
          </span>
        )}
      </div>
      {data.hasRight !== false && (
        <Handle type="source" position={Position.Right} style={{ background: accent, border: "none", width: 7, height: 7 }} />
      )}
    </div>
  );
}

const nodeTypes = { govNode: GovNodeCard };

export default function GovernanceGraphCanvas({
  agentId,
  auditDone,
  auditMs,
  govResult,
  running,
}: GovernanceGraphCanvasProps) {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const visited = useMemo(() => new Set(govResult?.nodes_visited ?? []), [govResult]);
  const hasRun = Boolean(govResult);
  const isLoop = visited.has("forensics_agent") || visited.has("policy_simulator_agent");
  const isScope = visited.has("purpose_tuner_agent");
  const isHealthy = govResult?.severity === "healthy";
  const retries = govResult?.verifier_retries ?? 0;

  const toolCallsByNode = useMemo(() => {
    const map: Record<string, typeof govResult extends null ? never : NonNullable<typeof govResult>["tool_calls"]> = {};
    for (const tc of govResult?.tool_calls ?? []) {
      const key = String(tc.node || "unknown");
      if (!map[key]) map[key] = [];
      map[key].push(tc);
    }
    return map;
  }, [govResult]);

  const forensicsTools = toolCallsByNode["forensics_agent"] ?? [];
  const simulatorTools = toolCallsByNode["policy_simulator_agent"] ?? [];
  const purposeTools = toolCallsByNode["purpose_tuner_agent"] ?? [];
  const candidateTerms = (purposeTools[0]?.terms as string[] | undefined) ?? [];

  const nodes: Node<GovNodeData>[] = useMemo(() => {
    const approvalTone: GovNodeTone = !govResult
      ? "idle"
      : govResult.interrupted
        ? "amber"
        : govResult.approved === true
          ? "green"
          : govResult.approved === false
            ? "red"
            : "idle";

    const verifierBadge = !visited.has("verifier_node")
      ? undefined
      : retries > 0
        ? `RETRY ${retries}/2`
        : "PASS";

    const simSavings = govResult?.proposal?.estimated_savings_usd;
    const simFp = govResult?.proposal?.estimated_false_blocks;

    return [
      {
        id: "triage_supervisor",
        type: "govNode",
        draggable: false,
        position: { x: 10, y: 120 },
        data: {
          title: "Triage Supervisor",
          line1: govResult?.summary ? govResult.summary.slice(0, 44) : auditMs ? `Autopsy ${auditMs.toFixed(0)} ms` : "Classifies incident",
          line2: `${(toolCallsByNode["triage_supervisor"] ?? []).length} triage tools`,
          badge: running ? "RUN" : govResult?.severity,
          tone: running
            ? "active"
            : !govResult
              ? auditDone ? "green" : "idle"
              : isHealthy
                ? "green"
                : govResult.severity === "scope_drift"
                  ? "amber"
                  : "red",
          dimmed: false,
          selected: selectedNodeId === "triage_supervisor",
          hasLeft: false,
        },
      },
      {
        id: "forensics_agent",
        type: "govNode",
        draggable: false,
        position: { x: 215, y: 24 },
        data: {
          title: "Forensics Agent",
          line1: forensicsTools.length > 0 ? forensicsTools.map((t) => t.tool.replace(/_/g, " ")).slice(0, 2).join(", ").slice(0, 38) : "Loop & block scan",
          line2: "ToolNode",
          badge: `${forensicsTools.length} tools`,
          tone: visited.has("forensics_agent") ? "active" : "idle",
          dimmed: hasRun && !isLoop,
          selected: selectedNodeId === "forensics_agent",
        },
      },
      {
        id: "policy_simulator_agent",
        type: "govNode",
        draggable: false,
        position: { x: 420, y: 24 },
        data: {
          title: "Policy Simulator",
          line1: simSavings != null && isLoop ? `Save $${simSavings.toFixed(4)} · ${simFp ?? 0} FP` : "Simulates budget cap",
          line2: `${simulatorTools.length} sim runs`,
          badge: govResult?.proposal?.patch_type === "budget_cap" ? "$ CAP" : undefined,
          tone: visited.has("policy_simulator_agent") ? "active" : "idle",
          dimmed: hasRun && !isLoop,
          selected: selectedNodeId === "policy_simulator_agent",
        },
      },
      {
        id: "purpose_tuner_agent",
        type: "govNode",
        draggable: false,
        position: { x: 315, y: 215 },
        data: {
          title: "Purpose Tuner",
          line1: candidateTerms.length > 0 ? candidateTerms.slice(0, 4).join(", ") : "Tests candidate terms",
          line2: `${purposeTools.length} rule tests`,
          badge: isScope ? "SCOPE" : undefined,
          tone: visited.has("purpose_tuner_agent") ? "amber" : "idle",
          dimmed: hasRun && !isScope,
          selected: selectedNodeId === "purpose_tuner_agent",
        },
      },
      {
        id: "verifier_node",
        type: "govNode",
        draggable: false,
        position: { x: 630, y: 120 },
        data: {
          title: "Verifier Critic",
          line1: retries > 0 ? `Critiqued (${retries}/2 retries)` : "Savings & FP guard",
          line2: "Critic gate",
          badge: verifierBadge,
          tone: !visited.has("verifier_node") ? "idle" : retries > 0 ? "amber" : "green",
          dimmed: hasRun && !visited.has("verifier_node"),
          selected: selectedNodeId === "verifier_node",
        },
      },
      {
        id: "human_approval",
        type: "govNode",
        draggable: false,
        position: { x: 835, y: 120 },
        data: {
          title: "Human Approval",
          line1: govResult?.interrupted
            ? "interrupt() paused"
            : govResult?.approved === true
              ? "Policy updated"
              : govResult?.approved === false
                ? "Rejection persisted"
                : "interrupt() gate",
          badge: govResult?.interrupted
            ? "PAUSED"
            : govResult?.approved === true
              ? "APPLIED"
              : govResult?.approved === false
                ? "REJECTED"
                : undefined,
          tone: approvalTone,
          pulse: Boolean(govResult?.interrupted),
          dimmed: hasRun && isHealthy,
          selected: selectedNodeId === "human_approval",
          hasRight: false,
        },
      },
    ];
  }, [
    auditDone,
    auditMs,
    candidateTerms,
    forensicsTools,
    govResult,
    hasRun,
    isHealthy,
    isLoop,
    isScope,
    purposeTools.length,
    retries,
    running,
    selectedNodeId,
    simulatorTools.length,
    toolCallsByNode,
    visited,
  ]);

  const edges: Edge[] = useMemo(() => {
    const mkEdge = (
      id: string,
      source: string,
      target: string,
      active: boolean,
      color = "var(--neon-cyan)",
      label?: string,
    ): Edge => ({
      id,
      source,
      target,
      animated: active,
      label,
      labelStyle: { fill: active ? color : "var(--ink-muted)", fontSize: 10, fontFamily: "var(--font-mono)" },
      labelBgStyle: { fill: "var(--surface)", fillOpacity: 0.9 },
      markerEnd: { type: MarkerType.ArrowClosed, color: active ? color : "var(--border-strong)" },
      style: {
        stroke: active ? color : "var(--border-strong)",
        strokeWidth: active ? 2 : 1.2,
        opacity: hasRun && !active ? 0.25 : 1,
      },
    });

    const verifierActive = visited.has("verifier_node");
    const approvalActive = Boolean(govResult?.interrupted || visited.has("human_approval"));
    const retryActive = retries > 0;

    return [
      mkEdge("e-triage-forensics", "triage_supervisor", "forensics_agent", isLoop, "var(--neon-cyan)", "loop_storm"),
      mkEdge("e-forensics-sim", "forensics_agent", "policy_simulator_agent", isLoop, "var(--neon-cyan)", "tool outputs"),
      mkEdge("e-triage-purpose", "triage_supervisor", "purpose_tuner_agent", isScope, "var(--neon-amber)", "scope_drift"),
      mkEdge("e-sim-verify", "policy_simulator_agent", "verifier_node", isLoop && verifierActive, "var(--neon-cyan)", "proposal"),
      mkEdge("e-purpose-verify", "purpose_tuner_agent", "verifier_node", isScope && verifierActive, "var(--neon-amber)", "proposal"),
      {
        ...mkEdge(
          "e-verify-retry",
          "verifier_node",
          "policy_simulator_agent",
          retryActive,
          "var(--neon-amber)",
          "retry (max 2)",
        ),
        type: "smoothstep",
        style: {
          stroke: retryActive ? "var(--neon-amber)" : "var(--border-strong)",
          strokeWidth: retryActive ? 2 : 1.1,
          strokeDasharray: "4 3",
          opacity: hasRun && !retryActive ? 0.25 : 1,
        },
      },
      mkEdge(
        "e-verify-approve",
        "verifier_node",
        "human_approval",
        approvalActive,
        govResult?.approved === true ? "var(--neon-lime)" : govResult?.approved === false ? "var(--neon-coral)" : "var(--neon-amber)",
        "verified",
      ),
    ];
  }, [govResult, hasRun, isLoop, isScope, retries, visited]);

  const selectedNodeTools = selectedNodeId ? toolCallsByNode[selectedNodeId] ?? [] : [];

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: selectedNodeId ? "minmax(0, 1fr) 310px" : "1fr",
        gap: 12,
        alignItems: "stretch",
      }}
    >
      <div
        className="card"
        style={{
          padding: 0,
          height: 360,
          minHeight: 360,
          flexShrink: 0,
          width: "100%",
          position: "relative",
          background: "var(--bg)",
          overflow: "hidden",
        }}
        aria-label="Closed-loop LangGraph architecture canvas"
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          defaultViewport={{ x: 14, y: 20, zoom: 0.92 }}
          fitView
          fitViewOptions={{ padding: 0.12, maxZoom: 1 }}
          minZoom={0.4}
          maxZoom={1.5}
          nodesDraggable={false}
          nodesConnectable={false}
          proOptions={{ hideAttribution: true }}
          onInit={(instance) => {
            window.requestAnimationFrame(() => void instance.fitView({ padding: 0.12, maxZoom: 1 }));
          }}
          onNodeClick={(_e, node) => setSelectedNodeId((prev) => (prev === node.id ? null : node.id))}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>

      {selectedNodeId && (
        <aside
          className="card"
          aria-label="Governance node inspector"
          style={{
            height: 360,
            overflowY: "auto",
            padding: 14,
            display: "grid",
            alignContent: "start",
            gap: 10,
          }}
        >
          <div className="row-between">
            <strong className="mono" style={{ fontSize: "0.84rem" }}>
              {selectedNodeId}
            </strong>
            <button type="button" className="btn btn-sm" onClick={() => setSelectedNodeId(null)}>
              Close
            </button>
          </div>

          <div className="mono" style={{ fontSize: "0.75rem", color: "var(--ink-secondary)" }}>
            Input: agent={agentId || "—"} · window=60m
          </div>

          {selectedNodeTools.length > 0 && (
            <div style={{ display: "grid", gap: 6 }}>
              <strong style={{ fontSize: "0.78rem" }}>Tool Calls ({selectedNodeTools.length})</strong>
              {selectedNodeTools.map((tc, idx) => (
                <div
                  key={`${tc.tool}-${idx}`}
                  className="mono"
                  style={{
                    fontSize: "0.72rem",
                    padding: "6px 8px",
                    border: "1px solid var(--border)",
                    borderRadius: "var(--radius-sm)",
                    background: "var(--bg)",
                  }}
                >
                  <div>{tc.tool}</div>
                  <div className="muted">
                    {JSON.stringify(
                      Object.fromEntries(
                        Object.entries(tc).filter(([k]) => k !== "node" && k !== "tool"),
                      ),
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {selectedNodeId === "verifier_node" && (
            <div style={{ fontSize: "0.78rem", display: "grid", gap: 4 }}>
              <strong>Critic Status</strong>
              <span className="mono numeric">
                Retries: {retries}/2 · {retries > 0 ? "Refined threshold on retry" : "Passed first check"}
              </span>
            </div>
          )}

          {govResult?.proposal && (selectedNodeId === "policy_simulator_agent" || selectedNodeId === "purpose_tuner_agent" || selectedNodeId === "human_approval") && (
            <div style={{ fontSize: "0.78rem", display: "grid", gap: 4 }}>
              <strong>Proposal Output</strong>
              <span className="mono">{govResult.proposal.rationale}</span>
            </div>
          )}

          {selectedNodeId === "triage_supervisor" && govResult?.summary && (
            <div style={{ fontSize: "0.78rem", display: "grid", gap: 4 }}>
              <strong>Classification Output</strong>
              <span>{govResult.summary}</span>
            </div>
          )}
        </aside>
      )}
    </div>
  );
}
