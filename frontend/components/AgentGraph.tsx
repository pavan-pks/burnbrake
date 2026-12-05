"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Background,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

export type AgentGraphProps = {
  agentId: string;
  wasteDetected: boolean;
  className?: string;
};

type StageData = {
  label: string;
  flagged?: boolean;
};

type StageNode = Node<StageData, "stage">;

function StageCard({ data }: NodeProps<StageNode>) {
  return (
    <div
      className={`relative flex h-16 w-48 items-center justify-between gap-4 rounded-card border bg-surface px-4 ${
        data.flagged ? "border-signal" : "border-hairline"
      }`}
    >
      <Handle
        type="target"
        position={Position.Top}
        isConnectable={false}
        className="!h-px !w-px !min-h-0 !min-w-0 !border-0 !bg-transparent"
      />
      <span className="truncate text-[14px] font-medium leading-[20px] text-ink">
        {data.label}
      </span>
      {data.flagged && (
        <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-signal" />
      )}
      <Handle
        type="source"
        position={Position.Bottom}
        isConnectable={false}
        className="!h-px !w-px !min-h-0 !min-w-0 !border-0 !bg-transparent"
      />
    </div>
  );
}

const NODE_TYPES = { stage: StageCard } as const;

export default function AgentGraph({
  agentId,
  wasteDetected,
  className,
}: AgentGraphProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const nodes = useMemo<StageNode[]>(
    () => [
      {
        id: "client",
        type: "stage",
        position: { x: 0, y: 0 },
        data: { label: "Client App" },
        draggable: false,
        selectable: false,
        connectable: false,
      },
      {
        id: "proxy",
        type: "stage",
        position: { x: 0, y: 96 },
        data: { label: "BurnBrake Proxy" },
        draggable: false,
        selectable: false,
        connectable: false,
      },
      {
        id: "agent",
        type: "stage",
        position: { x: 0, y: 192 },
        data: { label: agentId, flagged: wasteDetected },
        draggable: false,
        selectable: false,
        connectable: false,
      },
    ],
    [agentId, wasteDetected],
  );

  const edges = useMemo(
    () => [
      {
        id: "client-proxy",
        source: "client",
        target: "proxy",
        type: "straight" as const,
      },
      {
        id: "proxy-agent",
        source: "proxy",
        target: "agent",
        type: "straight" as const,
      },
    ],
    [],
  );

  return (
    <section
      aria-labelledby="agent-graph-heading"
      className={`flex flex-col rounded-panel border border-hairline bg-surface p-6 ${className ?? ""}`}
    >
      <h2
        id="agent-graph-heading"
        className="text-[18px] font-semibold leading-[24px] text-ink"
      >
        Agent Path
      </h2>

      <div className="mt-6 h-72">
        {mounted && (
          <ReactFlowProvider>
            <ReactFlow<StageNode>
              nodes={nodes}
              edges={edges}
              nodeTypes={NODE_TYPES}
              fitView
              fitViewOptions={{ padding: 0.08 }}
              minZoom={0.4}
              maxZoom={1.2}
              nodesDraggable={false}
              nodesConnectable={false}
              elementsSelectable={false}
              panOnDrag={false}
              panOnScroll={false}
              zoomOnScroll={false}
              zoomOnPinch={false}
              zoomOnDoubleClick={false}
              preventScrolling={false}
              proOptions={{ hideAttribution: true }}
            >
              <Background color="#E5E5E5" gap={24} size={1} />
            </ReactFlow>
          </ReactFlowProvider>
        )}
      </div>
    </section>
  );
}
