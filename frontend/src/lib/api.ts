export const API_BASE_URL = (
  import.meta.env.VITE_API_URL || "http://localhost:8000"
).replace(/\/+$/, "");

export const PROXY_BASE_URL = `${API_BASE_URL}/proxy/v1`;
export const GITHUB_URL = "https://github.com/pavan-pks/burnbrake";

const OPERATOR_KEY_STORAGE = "burnbrake-operator-key";

export function getOperatorKey(): string {
  try {
    return localStorage.getItem(OPERATOR_KEY_STORAGE) || "";
  } catch {
    return "";
  }
}

export function setOperatorKey(value: string): void {
  try {
    const trimmed = value.trim();
    if (trimmed) {
      localStorage.setItem(OPERATOR_KEY_STORAGE, trimmed);
    } else {
      localStorage.removeItem(OPERATOR_KEY_STORAGE);
    }
  } catch {
    /* ignore storage errors */
  }
}

export type AgentPolicy = {
  agent_id: string;
  is_paused: boolean;
  budget_limit_usd: number;
  rate_limit_rpm: number;
  breaker_enabled: boolean;
  circuit_tripped: boolean;
  auto_downgrade: boolean;
  allowed_purpose: string;
  enforcement_mode?: "enforce" | "shadow";
  fail_mode?: "open" | "closed";
  spend_usd: number;
  calls_count?: number;
  blocked_calls?: number;
};

export type UpstreamCredential = {
  id: number;
  label: string;
  provider: string;
  key_hint: string;
};

export type VirtualKey = {
  id: number;
  key_prefix: string;
  agent_id: string;
  credential_id: number;
  provider?: string;
  label: string;
  revoked: boolean;
  key?: string;
};

export type CallRecord = {
  id: number;
  agent_id: string;
  prompt: string;
  model: string;
  requested_model?: string;
  served_model?: string;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  unprotected_cost_usd: number;
  saved_usd: number;
  is_blocked: boolean;
  block_reason?: string;
  would_have_blocked?: boolean;
  gate_timings?: Record<string, { ms: number; result: string }> | null;
  latency_ms: number;
  timestamp: string;
};

export type AnalyticsSummary = {
  total_spend_usd: number;
  total_unprotected_usd: number;
  total_saved_usd: number;
  savings_rate_pct: number;
  total_tokens?: number;
  avg_latency_ms?: number;
  total_calls?: number;
  blocked_calls?: number;
};

export type AnalyticsPoint = {
  label?: string;
  timestamp?: string;
  cumulative_actual_usd: number;
  cumulative_unprotected_usd: number;
  cumulative_saved_usd: number;
};

export type AnalyticsResponse = {
  summary: AnalyticsSummary;
  timeseries: AnalyticsPoint[];
  by_model: Array<{ model: string; calls: number; spend_usd: number }>;
};

export type SpendProjection = {
  current_spend_usd: number;
  budget_limit_usd: number;
  remaining_budget_usd: number;
  burn_rate_per_hour: number;
  projected_24h_usd: number;
  projected_30d_usd: number;
  hours_to_cap_exhaustion: number | null;
};

export type ProjectionsResponse = {
  fleet: SpendProjection;
  by_agent: Record<string, SpendProjection>;
};

export type StreamEvent = {
  type: string;
  timestamp: string;
  agent_id?: string;
  requested_model?: string;
  served_model?: string;
  saved_usd?: number;
  reason?: string;
  log_line?: string;
  workbench_enabled?: boolean;
};

export type RedundancyFlag = {
  call_id_1: number;
  call_id_2: number;
  similarity_score: number;
  wasted_usd: number;
  root_cause: string;
  recommendation: string;
};

export type RouterFlag = {
  call_id: number;
  prompt_preview: string;
  complexity_score: number;
  model_used: string;
  cost_actual_usd: number;
  cost_mini_usd: number;
  overspend_usd: number;
  recommendation: string;
};

export type AuditTraceNode = {
  node: string;
  status: string;
  error?: string | null;
};

export type AuditResponse = {
  redundancy_output: {
    flags: RedundancyFlag[];
    total_waste_usd: number;
    bloat_flags_count: number;
    error: string | null;
  };
  router_output: {
    flags: RouterFlag[];
    total_overspend_usd: number;
    error: string | null;
  };
  report_output?: {
    markdown: string;
    total_waste_usd: number;
    total_overspend_usd: number;
    grand_total_usd: number;
    error: string | null;
  };
  errors?: Record<string, string | null>;
  trace?: {
    total_ms: number;
    nodes: AuditTraceNode[];
  };
};

export type ReportRecord = {
  agent_id: string;
  markdown: string;
  total_waste_usd: number;
  total_overspend_usd: number;
  grand_total_usd: number;
  created_at: string;
};

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const opKey = getOperatorKey();
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(opKey ? { "X-Operator-Key": opKey } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const json = (await res.json()) as { detail?: string; error?: string };
      detail = json.detail || json.error || detail;
    } catch {
      /* ignore non-json error body */
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

export async function checkHealth(): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE_URL}/`);
    return res.ok;
  } catch {
    return false;
  }
}

export async function getWorkbenchMode(): Promise<{ enabled: boolean }> {
  return apiRequest("/api/workbench/mode");
}

export async function setWorkbenchMode(enabled: boolean): Promise<{ enabled: boolean }> {
  return apiRequest("/api/workbench/mode", {
    method: "POST",
    body: JSON.stringify({ enabled }),
  });
}

export async function getAgents(): Promise<AgentPolicy[]> {
  const data = await apiRequest<{ agents?: AgentPolicy[] } | AgentPolicy[]>("/api/agents");
  return Array.isArray(data) ? data : (data.agents ?? []);
}

export async function getCalls(
  limit = 50,
  options?: { includePrompts?: boolean },
): Promise<CallRecord[]> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (options?.includePrompts === false) {
    params.set("include_prompts", "false");
  }
  const data = await apiRequest<{ calls?: CallRecord[] } | CallRecord[]>(
    `/api/calls?${params.toString()}`,
  );
  return Array.isArray(data) ? data : (data.calls ?? []);
}

export async function getAnalytics(hours?: number): Promise<AnalyticsResponse> {
  const qs = hours ? `?hours=${encodeURIComponent(String(hours))}` : "";
  return apiRequest(`/api/analytics${qs}`);
}

export async function getProjections(): Promise<ProjectionsResponse> {
  return apiRequest("/api/projections");
}

export async function savePolicy(
  agentId: string,
  policy: {
    is_paused: boolean;
    budget_limit_usd: number;
    rate_limit_rpm: number;
    breaker_enabled: boolean;
    auto_downgrade: boolean;
    allowed_purpose: string;
    enforcement_mode?: "enforce" | "shadow";
    fail_mode?: "open" | "closed";
  },
): Promise<AgentPolicy> {
  return apiRequest(`/api/policies/${encodeURIComponent(agentId)}`, {
    method: "PUT",
    body: JSON.stringify(policy),
  });
}

export async function applyPolicyFixes(agentId: string): Promise<void> {
  await apiRequest(`/api/policies/${encodeURIComponent(agentId)}/apply`, {
    method: "POST",
  });
}

export async function resetPolicy(agentId: string): Promise<void> {
  await apiRequest(`/api/policies/${encodeURIComponent(agentId)}/reset`, {
    method: "POST",
  });
}

export async function listCredentials(): Promise<UpstreamCredential[]> {
  const data = await apiRequest<{ credentials?: UpstreamCredential[] }>("/api/credentials");
  return data.credentials ?? [];
}

export async function createCredential(input: {
  label: string;
  provider: string;
  api_key: string;
}): Promise<UpstreamCredential> {
  return apiRequest("/api/credentials", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function listVirtualKeys(): Promise<VirtualKey[]> {
  const data = await apiRequest<{ keys?: VirtualKey[] }>("/api/keys");
  return data.keys ?? [];
}

export async function issueVirtualKey(input: {
  agent_id: string;
  credential_id: number;
  label?: string;
}): Promise<VirtualKey & { key: string }> {
  return apiRequest("/api/keys", {
    method: "POST",
    body: JSON.stringify({
      agent_id: input.agent_id,
      credential_id: input.credential_id,
      label: input.label ?? "",
    }),
  });
}

export async function revokeVirtualKey(id: number, permanent = false): Promise<void> {
  const qs = permanent ? "?permanent=true" : "";
  await apiRequest(`/api/keys/${id}${qs}`, { method: "DELETE" });
}

export async function runAudit(agentId: string, lookbackHours = 24): Promise<AuditResponse> {
  return apiRequest("/api/audit", {
    method: "POST",
    body: JSON.stringify({ agent_id: agentId, lookback_hours: lookbackHours }),
  });
}

export type PolicyPatchProposal = {
  agent_id: string;
  patch_type: "budget_cap" | "purpose_rule";
  proposed_budget_cap_usd?: number | null;
  proposed_purpose?: string | null;
  estimated_savings_usd: number;
  estimated_false_blocks: number;
  off_scope_catch_rate?: number;
  rationale: string;
  signature: string;
};

export type GovernanceToolCall = {
  node: string;
  tool: string;
  [key: string]: unknown;
};

export type GovernanceResponse = {
  thread_id: string;
  agent_id: string;
  severity: "healthy" | "loop_storm" | "scope_drift";
  nodes_visited: string[];
  tool_calls: GovernanceToolCall[];
  verifier_retries: number;
  proposal: PolicyPatchProposal | null;
  rejected_signatures: string[];
  interrupted: boolean;
  approved: boolean | null;
  resolution_status: string;
  summary: string;
};

export async function investigateAgent(
  agentId: string,
  windowMinutes = 60,
  threadId?: string,
): Promise<GovernanceResponse> {
  return apiRequest("/agents/investigate", {
    method: "POST",
    body: JSON.stringify({
      agent_id: agentId,
      window_minutes: windowMinutes,
      ...(threadId ? { thread_id: threadId } : {}),
    }),
  });
}

export async function approveInvestigation(
  threadId: string,
  approved: boolean,
  feedback = "",
): Promise<GovernanceResponse> {
  return apiRequest("/agents/approve", {
    method: "POST",
    body: JSON.stringify({
      thread_id: threadId,
      approved,
      feedback,
    }),
  });
}

export async function getLatestReport(agentId: string): Promise<ReportRecord | null> {
  const opKey = getOperatorKey();
  const res = await fetch(`${API_BASE_URL}/api/report/${encodeURIComponent(agentId)}`, {
    headers: opKey ? { "X-Operator-Key": opKey } : undefined,
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as ReportRecord;
}

export async function sendProxyTest(input: {
  agentId: string;
  apiKey: string;
  model: string;
  prompt: string;
}): Promise<{ status: number; body: Record<string, unknown>; elapsedMs: number }> {
  const started = performance.now();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Agent-ID": input.agentId,
  };
  if (input.apiKey.trim()) {
    headers.Authorization = `Bearer ${input.apiKey.trim()}`;
  }
  const res = await fetch(`${API_BASE_URL}/proxy/v1/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: input.model,
      messages: [{ role: "user", content: input.prompt }],
    }),
  });
  const elapsedMs = Math.round(performance.now() - started);
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }
  return { status: res.status, body, elapsedMs };
}
