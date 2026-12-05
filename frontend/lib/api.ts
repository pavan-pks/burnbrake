/**
 * BurnBrake API client.
 *
 * Every network call in the UI goes through this module. The backend base URL
 * is read from NEXT_PUBLIC_API_URL and falls back to the local FastAPI server.
 */

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"
).replace(/\/+$/, "");

/* -------------------------------------------------------------------------- */
/* Shared types                                                               */
/* -------------------------------------------------------------------------- */

export type HealthResponse = {
  status: string;
  service: string;
};

export type AgentSpend = {
  agent_id: string;
  spend_usd: number;
  calls: number;
};

export type MetricsResponse = {
  total_spend_usd: number;
  total_calls: number;
  blocked_calls: number;
  by_agent: AgentSpend[];
};

export type CallRecord = {
  id: number;
  agent_id: string;
  task_id: string;
  prompt: string;
  model: string;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  latency_ms: number;
  timestamp: string;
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

export type AuditResult = {
  redundancy_output: {
    flags: RedundancyFlag[];
    total_waste_usd: number;
  };
  router_output: {
    flags: RouterFlag[];
    total_overspend_usd: number;
  };
  report_output: {
    markdown: string;
    total_waste_usd: number;
    total_overspend_usd: number;
    grand_total_usd: number;
  } | null;
  error?: string;
};

export type ReportRecord = {
  id: number;
  agent_id: string;
  markdown: string;
  total_waste_usd: number;
  total_overspend_usd: number;
  grand_total_usd: number;
  created_at: string;
};

export type DemoTriggerResponse = {
  status: string;
};

export type PolicyResponse = {
  status: string;
  agent_id: string;
};

export type ProxyUsage = {
  prompt_tokens: number;
  completion_tokens: number;
};

export type ProxyResult =
  | {
      ok: true;
      reply: string;
      model: string;
      usage: ProxyUsage | null;
    }
  | {
      ok: false;
      blocked: boolean;
      message: string;
    };

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/* -------------------------------------------------------------------------- */
/* Internals                                                                  */
/* -------------------------------------------------------------------------- */

type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: JsonValue;
  headers?: Record<string, string>;
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 20_000;
const HEALTH_TIMEOUT_MS = 45_000;
const PROXY_TIMEOUT_MS = 60_000;
const AUDIT_TIMEOUT_MS = 120_000;

async function parseJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function errorMessageFrom(payload: unknown, status: number): string {
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    const detail = record.error ?? record.detail ?? record.message;
    if (typeof detail === "string" && detail.trim()) return detail;
  }
  if (typeof payload === "string" && payload.trim()) return payload.trim();
  return `Request failed (${status})`;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, headers, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      cache: "no-store",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    const payload = await parseJson(response);

    if (!response.ok) {
      throw new ApiError(errorMessageFrom(payload, response.status), response.status);
    }

    return payload as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ApiError("Request timed out", 408);
    }
    throw new ApiError(
      error instanceof Error ? error.message : "Network request failed",
      0,
    );
  } finally {
    clearTimeout(timeout);
  }
}

function asNumber(value: unknown, fallback = 0): number {
  const numeric = typeof value === "string" ? Number(value) : value;
  return typeof numeric === "number" && Number.isFinite(numeric) ? numeric : fallback;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/* -------------------------------------------------------------------------- */
/* Normalizers                                                                */
/* -------------------------------------------------------------------------- */

function normalizeMetrics(payload: unknown): MetricsResponse {
  const record = asRecord(payload);
  return {
    total_spend_usd: asNumber(record.total_spend_usd),
    total_calls: asNumber(record.total_calls),
    blocked_calls: asNumber(record.blocked_calls),
    by_agent: asArray(record.by_agent).map((entry) => {
      const agent = asRecord(entry);
      return {
        agent_id: asString(agent.agent_id, "unknown-agent"),
        spend_usd: asNumber(agent.spend_usd),
        calls: asNumber(agent.calls),
      };
    }),
  };
}

function normalizeCall(payload: unknown): CallRecord {
  const record = asRecord(payload);
  return {
    id: asNumber(record.id),
    agent_id: asString(record.agent_id, "unknown-agent"),
    task_id: asString(record.task_id),
    prompt: asString(record.prompt),
    model: asString(record.model, "unknown-model"),
    tokens_in: asNumber(record.tokens_in),
    tokens_out: asNumber(record.tokens_out),
    cost_usd: asNumber(record.cost_usd),
    latency_ms: asNumber(record.latency_ms),
    timestamp: asString(record.timestamp),
  };
}

function normalizeRedundancyFlag(payload: unknown): RedundancyFlag {
  const record = asRecord(payload);
  return {
    call_id_1: asNumber(record.call_id_1),
    call_id_2: asNumber(record.call_id_2),
    similarity_score: asNumber(record.similarity_score),
    wasted_usd: asNumber(record.wasted_usd),
    root_cause: asString(record.root_cause),
    recommendation: asString(record.recommendation),
  };
}

function normalizeRouterFlag(payload: unknown): RouterFlag {
  const record = asRecord(payload);
  return {
    call_id: asNumber(record.call_id),
    prompt_preview: asString(record.prompt_preview),
    complexity_score: asNumber(record.complexity_score),
    model_used: asString(record.model_used, "unknown-model"),
    cost_actual_usd: asNumber(record.cost_actual_usd),
    cost_mini_usd: asNumber(record.cost_mini_usd),
    overspend_usd: asNumber(record.overspend_usd),
    recommendation: asString(record.recommendation),
  };
}

function normalizeReport(payload: unknown): ReportRecord | null {
  const record = asRecord(payload);
  const markdown = asString(record.markdown);
  if (!markdown && record.id === undefined && record.agent_id === undefined) {
    return null;
  }
  return {
    id: asNumber(record.id),
    agent_id: asString(record.agent_id),
    markdown,
    total_waste_usd: asNumber(record.total_waste_usd),
    total_overspend_usd: asNumber(record.total_overspend_usd),
    grand_total_usd: asNumber(record.grand_total_usd),
    created_at: asString(record.created_at),
  };
}

/* -------------------------------------------------------------------------- */
/* Public API                                                                 */
/* -------------------------------------------------------------------------- */

export async function checkHealth(): Promise<HealthResponse> {
  const payload = await request<unknown>("/", { timeoutMs: HEALTH_TIMEOUT_MS });
  const record = asRecord(payload);
  return {
    status: asString(record.status, "offline"),
    service: asString(record.service, "BurnBrake"),
  };
}

export async function getMetrics(): Promise<MetricsResponse> {
  const payload = await request<unknown>("/api/metrics");
  return normalizeMetrics(payload);
}

export async function getCalls(limit = 30): Promise<CallRecord[]> {
  const payload = await request<unknown>(`/api/calls?limit=${limit}`);
  return asArray(payload).map(normalizeCall);
}

export async function triggerDemo(): Promise<DemoTriggerResponse> {
  const payload = await request<unknown>("/api/demo/trigger", { method: "POST" });
  return { status: asString(asRecord(payload).status, "started") };
}

/**
 * Sends a prompt through the BurnBrake proxy.
 *
 * HTTP 200 resolves with the model reply. HTTP 429 (circuit breaker open)
 * resolves with `ok: false` so the UI can render the halt state without
 * treating it as a transport failure.
 */
export async function sendProxyPrompt(
  agentId: string,
  model: string,
  prompt: string,
): Promise<ProxyResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);

  try {
    const response = await fetch(`${API_BASE_URL}/proxy/v1/chat/completions`, {
      method: "POST",
      cache: "no-store",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-Agent-ID": agentId,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: prompt }],
      }),
    });

    const payload = await parseJson(response);
    const record = asRecord(payload);

    if (response.status === 429) {
      return {
        ok: false,
        blocked: true,
        message: errorMessageFrom(payload, 429),
      };
    }

    if (!response.ok) {
      throw new ApiError(errorMessageFrom(payload, response.status), response.status);
    }

    if (typeof record.error === "string" && record.error.trim()) {
      return { ok: false, blocked: false, message: record.error };
    }

    const choices = asArray(record.choices);
    const firstChoice = asRecord(choices[0]);
    const reply = asString(asRecord(firstChoice.message).content);

    const usageRecord = asRecord(record.usage);
    const usage =
      usageRecord.prompt_tokens === undefined &&
      usageRecord.completion_tokens === undefined
        ? null
        : {
            prompt_tokens: asNumber(usageRecord.prompt_tokens),
            completion_tokens: asNumber(usageRecord.completion_tokens),
          };

    return { ok: true, reply, model, usage };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ApiError("Request timed out", 408);
    }
    throw new ApiError(
      error instanceof Error ? error.message : "Network request failed",
      0,
    );
  } finally {
    clearTimeout(timeout);
  }
}

export async function runAudit(
  agentId: string,
  lookbackHours = 24,
): Promise<AuditResult> {
  const payload = await request<unknown>("/api/audit", {
    method: "POST",
    timeoutMs: AUDIT_TIMEOUT_MS,
    body: { agent_id: agentId, lookback_hours: lookbackHours },
  });

  const record = asRecord(payload);
  if (typeof record.error === "string" && record.error.trim()) {
    throw new ApiError(record.error, 500);
  }

  const redundancy = asRecord(record.redundancy_output);
  const router = asRecord(record.router_output ?? record.model_router_output);
  const reportPayload = record.report_output;
  const reportRecord = reportPayload ? asRecord(reportPayload) : null;

  return {
    redundancy_output: {
      flags: asArray(redundancy.flags).map(normalizeRedundancyFlag),
      total_waste_usd: asNumber(redundancy.total_waste_usd),
    },
    router_output: {
      flags: asArray(router.flags).map(normalizeRouterFlag),
      total_overspend_usd: asNumber(router.total_overspend_usd),
    },
    report_output: reportRecord
      ? {
          markdown: asString(reportRecord.markdown),
          total_waste_usd: asNumber(reportRecord.total_waste_usd),
          total_overspend_usd: asNumber(reportRecord.total_overspend_usd),
          grand_total_usd: asNumber(reportRecord.grand_total_usd),
        }
      : null,
  };
}

/**
 * Fetches the newest autopsy report for an agent.
 * Resolves with `null` when the backend has no report recorded (HTTP 404).
 */
export async function getLatestReport(agentId: string): Promise<ReportRecord | null> {
  try {
    const payload = await request<unknown>(
      `/api/report/${encodeURIComponent(agentId)}`,
    );
    return normalizeReport(payload);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export async function applyFixes(agentId: string): Promise<PolicyResponse> {
  const payload = await request<unknown>(
    `/api/policies/${encodeURIComponent(agentId)}/apply`,
    { method: "POST" },
  );
  const record = asRecord(payload);
  return {
    status: asString(record.status, "applied"),
    agent_id: asString(record.agent_id, agentId),
  };
}

export async function resetPolicy(agentId: string): Promise<PolicyResponse> {
  const payload = await request<unknown>(
    `/api/policies/${encodeURIComponent(agentId)}/reset`,
    { method: "POST" },
  );
  const record = asRecord(payload);
  return {
    status: asString(record.status, "reset"),
    agent_id: asString(record.agent_id, agentId),
  };
}

/* -------------------------------------------------------------------------- */
/* Agent Gateway                                                              */
/* -------------------------------------------------------------------------- */

export type AgentStatus = "active" | "stopped";

export type Agent = {
  agent_id: string;
  status: AgentStatus;
  budget_cap_usd: number;
  spend_usd: number;
  calls: number;
  rate_limit_rpm: number;
  auto_downgrade: boolean;
  loop_breaker: boolean;
  circuit_open: boolean;
};

/** Editable policy shape held by the inspector before it is saved. */
export type AgentPolicyDraft = {
  status: AgentStatus;
  budget_cap_usd: number;
  rate_limit_rpm: number;
  auto_downgrade: boolean;
  loop_breaker: boolean;
};

export type AgentPolicyInput = AgentPolicyDraft;

function normalizeAgent(payload: unknown): Agent {
  const record = asRecord(payload);
  const rawStatus = asString(record.status, "active").toLowerCase();
  return {
    agent_id: asString(record.agent_id, "unknown-agent"),
    status: rawStatus === "stopped" ? "stopped" : "active",
    budget_cap_usd: asNumber(record.budget_cap_usd, asNumber(record.budget_usd)),
    spend_usd: asNumber(record.spend_usd),
    calls: asNumber(record.calls),
    rate_limit_rpm: asNumber(record.rate_limit_rpm, asNumber(record.rate_limit)),
    auto_downgrade: Boolean(record.auto_downgrade),
    loop_breaker: Boolean(record.loop_breaker ?? record.circuit_open),
    circuit_open: Boolean(record.circuit_open),
  };
}

/** Agents reported by the dedicated gateway endpoint. */
export async function getAgentRegistry(): Promise<Agent[]> {
  const payload = await request<unknown>("/api/agents");
  const list = Array.isArray(payload) ? payload : asArray(asRecord(payload).agents);
  return list.map(normalizeAgent);
}

/**
 * Agents derived from live telemetry.
 *
 * `GET /api/agents` is not part of the backend that ships today, and the
 * `agent_policies` table has no budget/rate/service columns. Until it does, the
 * canvas falls back to whatever agents the proxy has actually intercepted, so
 * it reflects real traffic instead of inventing rows.
 */
export async function getAgents(): Promise<Agent[]> {
  try {
    return await getAgentRegistry();
  } catch {
    const metrics = await getMetrics();
    return metrics.by_agent.map((entry) =>
      normalizeAgent({
        agent_id: entry.agent_id,
        status: "active",
        spend_usd: entry.spend_usd,
        calls: entry.calls,
        budget_cap_usd: 0,
        rate_limit_rpm: 0,
        auto_downgrade: false,
        loop_breaker: false,
        circuit_open: false,
      }),
    );
  }
}

/** Persists the gateway policy. Backend route pending — see FRONTEND_HANDOVER §8. */
export async function saveAgentPolicy(
  agentId: string,
  policy: AgentPolicyInput,
): Promise<{ status: string; agent_id: string }> {
  const payload = await request<unknown>(
    `/api/policies/${encodeURIComponent(agentId)}`,
    {
      method: "PUT",
      body: {
        status: policy.status,
        budget_cap_usd: policy.budget_cap_usd,
        rate_limit_rpm: policy.rate_limit_rpm,
        auto_downgrade: policy.auto_downgrade,
        loop_breaker: policy.loop_breaker,
      },
    },
  );
  const record = asRecord(payload);
  return {
    status: asString(record.status, "saved"),
    agent_id: asString(record.agent_id, agentId),
  };
}
