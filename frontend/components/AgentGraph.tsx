"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Background,
  Controls,
  Handle,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { IconPlus } from "@/components/icons";
import { useChartTheme } from "@/lib/chartTheme";
import type { Agent } from "@/lib/api";

export type AgentGraphProps = {
  agents: Agent[];
  selectedAgentId: string | null;
  onSelectAgent: (agentId: string | null) => void;
  onRegisterAgent: () => void;
};

type AgentNodeData = {
  agent: Agent;
  selected: boolean;
  alarming: boolean;
};

type StaticNodeData = {
  label: string;
  meta?: string;
};

type FlowNode = Node<AgentNodeData, "agent"> | Node<StaticNodeData, "static">;


function overBudget(agent: Agent): boolean {
  return agent.budget_cap_usd > 0 && agent.spend_usd >= agent.budget_cap_usd;
}

function isAlarming(agent: Agent): boolean {
  return agent.status === "stopped" || agent.circuit_open || overBudget(agent);
}

/* -------------------------------------------------------------------------- */
/* Nodes                                                                      */
/* -------------------------------------------------------------------------- */

function AgentCard({ data }: NodeProps<Node<AgentNodeData, "agent">>) {
  const { agent, selected, alarming } = data;

  return (
    <div
      className={`w-56 rounded-card border bg-surface px-4 py-3 transition-colors ${
        alarming ? "border-signal" : selected ? "border-ink" : "border-hairline hover:border-muted"
      } ${selected ? "ring-2 ring-ink ring-offset-2 ring-offset-surface" : ""}`}
    >
      <Handle
        type="target"
        position={Position.Left}
        isConnectable={false}
        className="!h-px !w-px !min-h-0 !min-w-0 !border-0 !bg-transparent"
      />
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className={`h-2 w-2 shrink-0 rounded-full ${
            alarming ? "bg-signal" : "bg-ink"
          }`}
        />
        <span className="truncate font-mono text-[14px] font-medium leading-[20px] text-ink">
          {agent.agent_id}
        </span>
      </div>
      <p className="numeric mt-2 font-mono text-[14px] leading-[20px] text-muted">
        ${agent.spend_usd.toFixed(4)}
        {agent.budget_cap_usd > 0 && (
          <span> / ${agent.budget_cap_usd.toFixed(2)}</span>
        )}
      </p>
      <Handle
        type="source"
        position={Position.Right}
        isConnectable={false}
        className="!h-px !w-px !min-h-0 !min-w-0 !border-0 !bg-transparent"
      />
    </div>
  );
}

function GatewayCard({ data }: NodeProps<Node<StaticNodeData, "static">>) {
  return (
    <div className="w-52 rounded-panel border border-ink bg-ink px-4 py-4">
      <Handle
        type="target"
        position={Position.Left}
        isConnectable={false}
        className="!h-px !w-px !min-h-0 !min-w-0 !border-0 !bg-transparent"
      />
      <p className="text-[18px] font-semibold leading-[24px] text-surface">
        {data.label}
      </p>
      <Handle
        type="source"
        position={Position.Right}
        isConnectable={false}
        className="!h-px !w-px !min-h-0 !min-w-0 !border-0 !bg-transparent"
      />
    </div>
  );
}

const NODE_TYPES = { agent: AgentCard, static: GatewayCard } as const;

/* -------------------------------------------------------------------------- */
/* Canvas                                                                     */
/* -------------------------------------------------------------------------- */

function Canvas({
  agents,
  selectedAgentId,
  onSelectAgent,
  onRegisterAgent,
  panelOpen,
}: AgentGraphProps & { panelOpen: boolean }) {
  const { fitView } = useReactFlow();
  const theme = useChartTheme();

  const nodes = useMemo<FlowNode[]>(() => {
    const gateway: FlowNode = {
      id: "gateway",
      type: "static",
      position: { x: 400, y: 260 },
      data: { label: "BurnBrake Gateway" },
      draggable: false,
      selectable: false,
      connectable: false,
    };

    const models: FlowNode = {
      id: "models",
      type: "static",
      position: { x: 760, y: 260 },
      data: { label: "LLM Models" },
      draggable: false,
      selectable: false,
      connectable: false,
    };

    // Agents fan out up and down the left column in a stable, sorted order.
    const sorted = [...agents].sort((a, b) => a.agent_id.localeCompare(b.agent_id));
    const rowGap = 112;
    const centre = 260;
    const startY = centre - ((sorted.length - 1) * rowGap) / 2;

    const agentNodes: FlowNode[] = sorted.map((agent, index) => ({
      id: agent.agent_id,
      type: "agent",
      position: { x: 40, y: startY + index * rowGap },
      data: {
        agent,
        selected: agent.agent_id === selectedAgentId,
        alarming: isAlarming(agent),
      },
      draggable: false,
      connectable: false,
    }));

    return [gateway, models, ...agentNodes];
  }, [agents, selectedAgentId]);

  const edges = useMemo<Edge[]>(() => {
    const agentEdges: Edge[] = agents.map((agent) => ({
      id: `${agent.agent_id}-gateway`,
      source: agent.agent_id,
      target: "gateway",
      type: "smoothstep",
      animated: false,
      style: {
        stroke: isAlarming(agent) ? theme.signal : theme.ink,
        strokeWidth: 1.5,
        opacity: agent.agent_id === selectedAgentId ? 1 : 0.35,
      },
    }));

    return [
      ...agentEdges,
      {
        id: "gateway-models",
        source: "gateway",
        target: "models",
        type: "smoothstep",
        style: { stroke: theme.ink, strokeWidth: 1.5 },
      },
    ];
  }, [agents, selectedAgentId, theme.ink, theme.signal]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fitView({ padding: 0.16, duration: 240, maxZoom: 1 });
    }, 60);
    return () => clearTimeout(timer);
  }, [agents.length, panelOpen, fitView]);

  return (
    <ReactFlow<FlowNode>
      nodes={nodes}
      edges={edges}
      nodeTypes={NODE_TYPES}
      onNodeClick={(_, node) => {
        if (node.type === "agent") onSelectAgent(node.id);
      }}
      onPaneClick={() => onSelectAgent(null)}
      fitView
      fitViewOptions={{ padding: 0.16, maxZoom: 1 }}
      minZoom={0.35}
      maxZoom={1.4}
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable
      panOnScroll
      zoomOnScroll={false}
      zoomOnPinch
      zoomOnDoubleClick={false}
      preventScrolling={false}
      proOptions={{ hideAttribution: true }}
    >
      <Background color={theme.hairline} gap={24} size={1} />
      <Controls
        showInteractive={false}
        position="bottom-left"
        className="!rounded-lg !border !border-hairline !bg-surface !shadow-none"
      />

      <Panel position="top-left">
      <button
        type="button"
        onClick={onRegisterAgent}
        className="inline-flex items-center gap-2 rounded-lg border border-hairline bg-surface px-3 py-2 text-[14px] font-medium leading-[20px] text-ink transition-colors hover:border-ink"
      >
        <IconPlus />
        Register Agent
      </button>
      </Panel>
    </ReactFlow>
  );
}

export default function AgentGraph(props: AgentGraphProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const onSelectAgent = useCallback(
    (agentId: string | null) => props.onSelectAgent(agentId),
    [props],
  );

  return (
    <div className="h-full w-full">
      {mounted ? (
        <ReactFlowProvider>
          <Canvas
            {...props}
            onSelectAgent={onSelectAgent}
            panelOpen={props.selectedAgentId !== null}
          />
        </ReactFlowProvider>
      ) : (
        <div className="h-full w-full" />
      )}
    </div>
  );
}
