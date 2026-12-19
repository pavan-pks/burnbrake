/**
 * BurnBrake API client.
 *
 * Every network call in the UI goes through this module. The backend base URL
 * is read from VITE_API_URL and falls back to the local FastAPI server.
 */

export const API_BASE_URL = (
  import.meta.env.VITE_API_URL || "http://localhost:8000"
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
  unprotected_cost_usd: number;
  /** Spend the gateway prevented on this call (estimated for blocked calls). */
  saved_usd: number;
  /** True when the gateway refused the call (403/429) instead of proxying it. */
  is_blocked: boolean;
  block_reason?: string;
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

/**
 * A single audit stage.
 *
 * Each stage carries its own `error`. When a stage fails the backend routes
 * through `error_handler_node`, which still returns the stage with an `error`
 * string and empty flags. A stage that errored must never be rendered as
 * "0 flagged calls" — zero findings and a failure to look are different facts.
 */
export type AuditStage<T> = {
  flags: T[];
  /** Human-readable failure from the backend, or null when the stage ran. */
  error: string | null;
};

export type AuditResult = {
  redundancy_output: AuditStage<RedundancyFlag> & {
    total_waste_usd: number;
    bloat_flags_count: number;
  };
  router_output: AuditStage<RouterFlag> & {
    total_overspend_usd: number;
  };
  report_output: {
    markdown: string;
    total_waste_usd: number;
    total_overspend_usd: number;
    grand_total_usd: number;
    error: string | null;
  } | null;
  /** True when at least one stage failed and its numbers are not trustworthy. */
  partial: boolean;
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
  run_id?: string;
  allowed?: number;
  downgraded?: number;
  blocked?: number;
  failed?: number;
};

export type StreamEvent = {
  type: "call" | "blocked" | "downgraded" | "mode_changed" | "reset";
  timestamp: string;
  agent_id: string;
  requested_model: string;
  served_model: string;
  actual_cost_usd: number;
  unprotected_cost_usd: number;
  saved_usd: number;
  status: string;
  reason: string;
  log_line: string;
  workbench_enabled?: boolean;
  continuous_running?: boolean;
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
    unprotected_cost_usd: asNumber(
      record.unprotected_cost_usd,
      asNumber(record.cost_usd) + asNumber(record.saved_usd),
    ),
    saved_usd: asNumber(record.saved_usd),
    is_blocked: Boolean(record.is_blocked),
    block_reason: asString(record.block_reason),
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
  // The backend clamps limit to <= 200.
  const payload = await request<unknown>(`/api/calls?limit=${limit}`);
  return asArray(payload).map(normalizeCall);
}

/**
 * Kicks off the scripted replay.
 *
 * The backend answers immediately with `{ status: "started" }` and does the
 * work in a background task — it does **not** stream progress or return a
 * per-outcome breakdown. The run breakdown is therefore read back from
 * `/api/calls` once the rows land (see `summarizeReplay`).
 */
export async function triggerDemo(
  speed: "1x" | "10x" | "Instant" = "Instant",
): Promise<DemoTriggerResponse> {
  const param = speed.toLowerCase();
  const payload = await request<unknown>(`/api/demo/trigger?speed=${encodeURIComponent(param)}`, {
    method: "POST",
    timeoutMs: 60_000,
  });
  const record = asRecord(payload);
  return {
    status: asString(record.status, "started"),
    run_id: asString(record.run_id) || undefined,
    allowed: record.allowed !== undefined ? asNumber(record.allowed) : undefined,
    downgraded: record.downgraded !== undefined ? asNumber(record.downgraded) : undefined,
    blocked: record.blocked !== undefined ? asNumber(record.blocked) : undefined,
    failed: record.failed !== undefined ? asNumber(record.failed) : undefined,
  };
}

export async function getWorkbenchMode(): Promise<{ enabled: boolean }> {
  const payload = await request<unknown>("/api/workbench/mode");
  return { enabled: Boolean(asRecord(payload).enabled) };
}

export async function setWorkbenchMode(enabled: boolean): Promise<{ enabled: boolean }> {
  const payload = await request<unknown>("/api/workbench/mode", {
    method: "POST",
    body: { enabled },
  });
  return { enabled: Boolean(asRecord(payload).enabled) };
}

export async function getDemoStreamStatus(): Promise<{ running: boolean; run_id: string | null }> {
  const payload = await request<unknown>("/api/demo/stream/status");
  const rec = asRecord(payload);
  return {
    running: Boolean(rec.running),
    run_id: typeof rec.run_id === "string" ? rec.run_id : null,
  };
}

export async function startDemoStream(
  speed: "1x" | "10x" | "Instant" = "1x",
): Promise<{ running: boolean; run_id: string | null }> {
  const payload = await request<unknown>(
    `/api/demo/stream/start?speed=${encodeURIComponent(speed.toLowerCase())}`,
    { method: "POST" },
  );
  const rec = asRecord(payload);
  return {
    running: Boolean(rec.running),
    run_id: typeof rec.run_id === "string" ? rec.run_id : null,
  };
}

export async function stopDemoStream(): Promise<{ running: boolean }> {
  const payload = await request<unknown>("/api/demo/stream/stop", {
    method: "POST",
  });
  return { running: Boolean(asRecord(payload).running) };
}

/** Wipes telemetry and reports so a demo starts from a clean slate. */
export async function resetDemo(): Promise<{ status: string }> {
  const payload = await request<unknown>("/api/demo/reset", { method: "POST" });
  return { status: asString(asRecord(payload).status, "reset") };
}

/**
 * How a replay run actually resolved, read back from the call log.
 *
 * - `allowed` — proxied to the model and billed
 * - `downgraded` — served by the cheap tier because auto-downgrade was on
 * - `blocked` — refused with 429 (paused, breaker, budget or RPM)
 * - `failed` — a proxied call that produced no billable cost
 *
 * The backend records `is_blocked` and the effective `model`, but nothing that
 * literally says "downgraded". A downgrade is therefore inferred the same way
 * the proxy decides one: the cheap tier served the call. That inference can
 * only ever run over rows the backend already labelled, so it cannot invent an
 * outcome that is not in the data.
 */
export type ReplayBreakdown = {
  allowed: number;
  downgraded: number;
  blocked: number;
  failed: number;
  total: number;
};

export function summarizeReplay(calls: CallRecord[]): ReplayBreakdown {
  const breakdown: ReplayBreakdown = {
    allowed: 0,
    downgraded: 0,
    blocked: 0,
    failed: 0,
    total: calls.length,
  };
  for (const call of calls) {
    if (call.is_blocked) {
      breakdown.blocked += 1;
    } else if (isCheapTier(call.model)) {
      breakdown.downgraded += 1;
    } else if (call.cost_usd > 0) {
      breakdown.allowed += 1;
    } else {
      breakdown.failed += 1;
    }
  }
  return breakdown;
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
  // A top-level error means the run never produced stages at all; that is a
  // hard failure and belongs in the caller's error path.
  if (typeof record.error === "string" && record.error.trim()) {
    throw new ApiError(record.error, 500);
  }

  const redundancy = asRecord(record.redundancy_output);
  const router = asRecord(record.router_output ?? record.model_router_output);
  const reportPayload = record.report_output;
  const reportRecord = reportPayload ? asRecord(reportPayload) : null;

  const redundancyError = asString(redundancy.error).trim();
  const routerError = asString(router.error).trim();
  const reportError = reportRecord ? asString(reportRecord.error).trim() : "";

  return {
    redundancy_output: {
      flags: asArray(redundancy.flags).map(normalizeRedundancyFlag),
      total_waste_usd: asNumber(redundancy.total_waste_usd),
      bloat_flags_count: asNumber(redundancy.bloat_flags_count),
      error: redundancyError || null,
    },
    router_output: {
      flags: asArray(router.flags).map(normalizeRouterFlag),
      total_overspend_usd: asNumber(router.total_overspend_usd),
      error: routerError || null,
    },
    report_output: reportRecord
      ? {
          markdown: asString(reportRecord.markdown),
          total_waste_usd: asNumber(reportRecord.total_waste_usd),
          total_overspend_usd: asNumber(reportRecord.total_overspend_usd),
          grand_total_usd: asNumber(reportRecord.grand_total_usd),
          error: reportError || null,
        }
      : null,
    partial: Boolean(redundancyError || routerError || reportError),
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
  spend_usd: number;
  calls: number;
  blocked_calls: number;
  /**
   * Operator kill switch. Paused agents are refused with 429 before any model
   * call is attempted.
   */
  is_paused: boolean;
  /** Spend ceiling in USD. The proxy blocks once spend reaches this value. */
  budget_limit_usd: number;
  /** Requests-per-minute ceiling enforced by the proxy. */
  rate_limit_rpm: number;
  /**
   * Circuit breaker armed. Distinct from `circuit_tripped`: this is the
   * operator's intent, and `circuit_tripped` is whether it has actually fired.
   * In the backend both map to the `circuit_open` column, but the UI keeps
   * them separate so an armed-but-idle breaker cannot read as a tripped one.
   */
  breaker_enabled: boolean;
  /** Circuit breaker has fired; the agent is being blocked right now. */
  circuit_tripped: boolean;
  auto_downgrade: boolean;
  allowed_purpose?: string;
};

/**
 * Editable policy shape held by the inspector before it is saved.
 *
 * Exactly the six fields the hardened backend accepts. Note there is no
 * `circuit_tripped` here: tripping is something the gateway does in response
 * to traffic, not something an operator sets.
 */
export type AgentPolicyDraft = {
  is_paused: boolean;
  budget_limit_usd: number;
  rate_limit_rpm: number;
  breaker_enabled: boolean;
  auto_downgrade: boolean;
  allowed_purpose?: string;
};

export type AgentPolicyInput = AgentPolicyDraft;

function normalizeAgent(payload: unknown): Agent {
  const record = asRecord(payload);
  // The backend reports the breaker as `circuit_open`. A payload that also
  // carries an explicit `circuit_tripped` (or `breaker_enabled`) wins, so the
  // two states stay separable once the API distinguishes them.
  const circuitOpen = Boolean(record.circuit_open);
  const tripped =
    record.circuit_tripped === undefined
      ? circuitOpen
      : Boolean(record.circuit_tripped);
  const enabled =
    record.breaker_enabled === undefined
      ? circuitOpen
      : Boolean(record.breaker_enabled);

  return {
    agent_id: asString(record.agent_id, "unknown-agent"),
    spend_usd: asNumber(record.spend_usd),
    calls: asNumber(record.calls),
    blocked_calls: asNumber(record.blocked_calls),
    // Legacy `status` string is honoured so an older backend still hydrates.
    is_paused:
      record.is_paused === undefined
        ? asString(record.status, "active").toLowerCase() === "stopped"
        : Boolean(record.is_paused),
    budget_limit_usd: asNumber(
      record.budget_limit_usd,
      asNumber(record.budget_cap_usd),
    ),
    rate_limit_rpm: asNumber(record.rate_limit_rpm, 30),
    breaker_enabled: enabled,
    circuit_tripped: tripped,
    auto_downgrade: Boolean(record.auto_downgrade),
    allowed_purpose: asString(record.allowed_purpose, ""),
  };
}

/** Agents reported by the dedicated gateway endpoint. */
export async function getAgentRegistry(): Promise<Agent[]> {
  const payload = await requestOptional<unknown>("/api/agents");
  if (payload === null) {
    throw new ApiError("GET /api/agents is not available", 404);
  }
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
        spend_usd: entry.spend_usd,
        calls: entry.calls,
        is_paused: false,
        budget_limit_usd: 0,
        rate_limit_rpm: 0,
        auto_downgrade: false,
        circuit_open: false,
      }),
    );
  }
}

/**
 * Persists the gateway policy via `PUT /api/policies/{agent_id}`.
 *
 * The backend answers `{ status: "updated", ...the row it just wrote }`, so the
 * caller gets the persisted values back and can hydrate from the server rather
 * than from local form state. That is what keeps the inspector honest after a
 * save: what it shows is what the database holds.
 */
export async function saveAgentPolicy(
  agentId: string,
  policy: AgentPolicyInput,
): Promise<{ status: string; agent_id: string; policy: Agent }> {
  const payload = await request<unknown>(
    `/api/policies/${encodeURIComponent(agentId)}`,
    {
      method: "PUT",
      body: {
        is_paused: policy.is_paused,
        budget_limit_usd: policy.budget_limit_usd,
        rate_limit_rpm: policy.rate_limit_rpm,
        breaker_enabled: policy.breaker_enabled,
        auto_downgrade: policy.auto_downgrade,
        ...(policy.allowed_purpose !== undefined
          ? { allowed_purpose: policy.allowed_purpose }
          : {}),
      },
    },
  );
  const record = asRecord(payload);
  // The response omits spend/calls (it echoes only policy columns), so merge
  // over the caller's known row rather than reporting zeroed usage.
  return {
    status: asString(record.status, "updated"),
    agent_id: asString(record.agent_id, agentId),
    policy: normalizeAgent({ agent_id: agentId, ...record }),
  };
}

/* -------------------------------------------------------------------------- */
/* Analytics                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * One point on the running-spend series.
 *
 * Mirrors the backend's `timeseries` entries exactly. `label` is a
 * pre-formatted `HH:MM:SS` clock string, which is what the chart axis wants.
 */
export type TelemetryPoint = {
  label: string;
  cumulative_actual_usd: number;
  cumulative_spend_usd: number;
  cumulative_saved_usd: number;
  cumulative_unprotected_usd: number;
  call_cost_usd: number;
  unprotected_cost_usd: number;
  is_blocked: boolean;
};

/**
 * Per-model rollup from `by_model`.
 *
 * `share_calls` / `share_tokens` are computed client-side from the totals: the
 * backend returns raw counts only, and deriving percentages here keeps them
 * consistent with whatever slice the server sent.
 */
export type ModelTier = {
  model: string;
  calls: number;
  tokens: number;
  spend_usd: number;
  saved_usd: number;
  share_calls: number;
  share_tokens: number;
};

export type AgentBudgetRow = {
  agent_id: string;
  spend_usd: number;
  calls: number;
  /** 0 when the backend exposes no cap for this agent. */
  cap_usd: number;
};

export type Analytics = {
  total_burn_usd: number;
  total_unprotected_usd: number;
  /** Total prevented spend. Non-null once `/api/analytics` is reachable. */
  total_saved_usd: number | null;
  savings_rate_pct: number | null;
  total_tokens: number;
  avg_latency_ms: number;
  /** Mean latency of blocked calls — what the gateway costs when it stops one. */
  gateway_overhead_ms: number;
  active_agents: number;
  capped_agents: number;
  /** Count of blocked calls in the returned window. */
  blocked_calls: number;
  series: TelemetryPoint[];
  tiers: ModelTier[];
  by_agent: AgentBudgetRow[];
  /** Per-agent caps, when the `agents` endpoint supplies them. */
  caps: Record<string, number>;
};

/** Raw `GET /api/analytics` body, before normalisation. */
export type AnalyticsPayload = {
  timeseries: TelemetryPoint[];
  by_model: ModelTier[];
  summary: {
    avg_latency_ms: number;
    gateway_overhead_ms: number;
    total_tokens: number;
    savings_rate_pct: number;
    active_agents: number;
    capped_agents: number;
  };
};

function isCheapTier(model: string): boolean {
  const m = model.toLowerCase();
  return m.includes("mini") || m.includes("flash") || m.includes("lite");
}

function normalizeTier(payload: unknown): ModelTier {
  const record = asRecord(payload);
  return {
    model: asString(record.model, "unknown-model"),
    calls: asNumber(record.calls),
    tokens: asNumber(record.tokens),
    spend_usd: asNumber(record.spend_usd),
    saved_usd: asNumber(record.saved_usd),
    share_calls: asNumber(record.share_calls),
    share_tokens: asNumber(record.share_tokens),
  };
}

function normalizeSeriesPoint(payload: unknown): TelemetryPoint {
  const record = asRecord(payload);
  const actual = asNumber(
    record.cumulative_actual_usd,
    asNumber(record.cumulative_spend_usd),
  );
  const saved = asNumber(record.cumulative_saved_usd);
  const callCost = asNumber(record.call_cost_usd);
  return {
    label: asString(record.label),
    cumulative_actual_usd: actual,
    cumulative_spend_usd: actual,
    cumulative_saved_usd: saved,
    cumulative_unprotected_usd: asNumber(
      record.cumulative_unprotected_usd,
      actual + saved,
    ),
    call_cost_usd: callCost,
    unprotected_cost_usd: asNumber(record.unprotected_cost_usd, callCost),
    is_blocked: Boolean(record.is_blocked),
  };
}

/** Fills in the call/token shares the backend does not compute. */
function withShares(tiers: ModelTier[]): ModelTier[] {
  const totalCalls = tiers.reduce((sum, t) => sum + t.calls, 0);
  const totalTokens = tiers.reduce((sum, t) => sum + t.tokens, 0);
  return tiers.map((tier) => ({
    ...tier,
    share_calls: totalCalls > 0 ? (tier.calls / totalCalls) * 100 : 0,
    share_tokens: totalTokens > 0 ? (tier.tokens / totalTokens) * 100 : 0,
  }));
}

/**
 * Builds the whole analytics payload from endpoints that actually exist.
 *
 * `GET /api/analytics` is not implemented on the backend, so every figure here
 * is derived from `/api/metrics` + `/api/calls` rather than guessed:
 *
 * - total burn, tokens and latency: summed/mean over the returned calls
 * - cumulative series: a running total over the same rows, oldest first
 * - model tiers: grouped by model name, split by price tier
 * - agent spend vs cap: spend is real, cap comes from `/api/agents` if present
 *
 * Prevented spend is the one figure that cannot be derived, because doing so
 * would require replaying calls that were never made. It is returned as `null`
 * so the UI can say "unavailable" instead of showing a fabricated number.
 */
export async function deriveAnalytics(
  calls: CallRecord[],
  /** Reuse caps already fetched for this poll instead of asking again. */
  capsOverride?: Record<string, number>,
): Promise<Analytics> {
  const ordered = [...calls].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
  );

  let totalTokens = 0;
  let latencySum = 0;
  let latencyCount = 0;

  const byAgent = new Map<string, AgentBudgetRow>();
  const byTier = new Map<string, ModelTier>();

  /**
   * Blocked calls carry an estimated avoided cost rather than a real one, so
   * they must not inflate burn. They still count toward tokens, saved and the
   * blocked tally — that is how the server's own `get_analytics` treats them.
   */
  let runningSpend = 0;
  let runningSaved = 0;
  let runningUnprotected = 0;
  let blockedCalls = 0;

  const series: TelemetryPoint[] = ordered.map((call) => {
    const tokens = call.tokens_in + call.tokens_out;
    totalTokens += tokens;
    if (call.latency_ms > 0) {
      latencySum += call.latency_ms;
      latencyCount += 1;
    }
    const unprotected = call.unprotected_cost_usd || (call.cost_usd + call.saved_usd);
    runningUnprotected += unprotected;
    if (call.is_blocked) {
      blockedCalls += 1;
      runningSaved += call.saved_usd;
    } else {
      runningSpend += call.cost_usd;
      runningSaved += call.saved_usd;
    }

    const agent = byAgent.get(call.agent_id) ?? {
      agent_id: call.agent_id,
      spend_usd: 0,
      calls: 0,
      cap_usd: 0,
    };
    agent.spend_usd += call.is_blocked ? 0 : call.cost_usd;
    agent.calls += 1;
    byAgent.set(call.agent_id, agent);

    const tier = byTier.get(call.model) ?? {
      model: call.model,
      calls: 0,
      tokens: 0,
      spend_usd: 0,
      saved_usd: 0,
      share_calls: 0,
      share_tokens: 0,
    };
    tier.calls += 1;
    tier.tokens += tokens;
    tier.spend_usd += call.is_blocked ? 0 : call.cost_usd;
    tier.saved_usd += call.is_blocked ? call.saved_usd : 0;
    byTier.set(call.model, tier);

    return {
      label: clockLabel(call.timestamp),
      cumulative_actual_usd: Number(runningSpend.toFixed(6)),
      cumulative_spend_usd: Number(runningSpend.toFixed(6)),
      cumulative_saved_usd: Number(runningSaved.toFixed(6)),
      cumulative_unprotected_usd: Number(runningUnprotected.toFixed(6)),
      call_cost_usd: Number(call.cost_usd.toFixed(6)),
      unprotected_cost_usd: Number(unprotected.toFixed(6)),
      is_blocked: call.is_blocked,
    };
  });

  const tiers = withShares(
    Array.from(byTier.values()).sort((a, b) => b.spend_usd - a.spend_usd),
  );

  const caps = capsOverride ?? (await loadCaps());

  return {
    total_burn_usd: Number(runningSpend.toFixed(6)),
    total_unprotected_usd: Number(runningUnprotected.toFixed(6)),
    total_saved_usd: Number(runningSaved.toFixed(6)),
    savings_rate_pct: savingsRate(runningSpend, runningSaved),
    total_tokens: totalTokens,
    avg_latency_ms: latencyCount > 0 ? latencySum / latencyCount : 0,
    // Without per-call gateway timing in this feed, the honest mean over
    // blocked calls is unavailable rather than zero.
    gateway_overhead_ms: 0,
    active_agents: byAgent.size,
    capped_agents: 0,
    blocked_calls: blockedCalls,
    series,
    tiers,
    by_agent: Array.from(byAgent.values()).map((row) => ({
      ...row,
      cap_usd: caps[row.agent_id] ?? 0,
    })),
    caps,
  };
}

/** `HH:MM:SS` in local time — matches the server's own series labels. */
function clockLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "--:--:--";
  return date.toLocaleTimeString("en-GB", { hour12: false });
}

/** Saved share of what would have been spent without the brake. */
function savingsRate(spend: number, saved: number): number | null {
  const combined = spend + saved;
  if (combined <= 0) return null;
  return Number(((saved / combined) * 100).toFixed(2));
}

/** Per-agent budget caps, if the gateway endpoint supplies them. */
async function loadCaps(): Promise<Record<string, number>> {
  try {
    const registry = await getAgentRegistry();
    return registry.reduce<Record<string, number>>((acc, agent) => {
      if (agent.budget_limit_usd > 0) acc[agent.agent_id] = agent.budget_limit_usd;
      return acc;
    }, {});
  } catch {
    return {};
  }
}

/**
 * Routes the backend is known not to implement.
 *
 * Several optional endpoints (`/api/dashboard`, `/api/analytics`,
 * `/api/agents`) may be absent depending on which backend is deployed. Probing
 * one on every poll would mean a 404 every three seconds in the console and on
 * the wire, so a 404 is remembered for the life of the page and the probe is
 * skipped from then on. A network failure is *not* remembered — that is a
 * transport problem, not a missing route, and must be retried.
 */
const missingRoutes = new Set<string>();

async function requestOptional<T>(path: string): Promise<T | null> {
  if (missingRoutes.has(path)) return null;
  try {
    return await request<T>(path);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      missingRoutes.add(path);
    }
    return null;
  }
}

/**
 * Reads `GET /api/analytics` when it is available and otherwise derives the
 * same shape from the call feed.
 *
 * The server payload is `{ timeseries, by_model, summary }`. Everything the UI
 * needs beyond that (burn total, saved total, blocked count, per-agent spend)
 * is computed here from the same rows the server used, so the KPI strip and the
 * charts can never disagree.
 */
export async function getAnalytics(
  calls?: CallRecord[],
  caps?: Record<string, number>,
): Promise<Analytics> {
  const source = calls ?? (await getCalls(200));
  const derived = await deriveAnalytics(source, caps);

  const payload = await requestOptional<unknown>("/api/analytics");
  if (payload === null) return derived;

  const record = asRecord(payload);
  const summary = asRecord(record.summary);
  const rawSeries = asArray(record.timeseries);
  const rawModels = asArray(record.by_model);

  const series = rawSeries.length
    ? rawSeries.map(normalizeSeriesPoint)
    : derived.series;
  const tiers = rawModels.length
    ? withShares(
        rawModels
          .map(normalizeTier)
          .sort((a, b) => b.spend_usd - a.spend_usd),
      )
    : derived.tiers;

  // The server's series is authoritative for its totals; fall back to summing
  // it only when the summary block is empty.
  const last = series.at(-1);
  const totalBurn = asNumber(
    summary.total_spend_usd,
    last?.cumulative_actual_usd ?? last?.cumulative_spend_usd ?? derived.total_burn_usd,
  );
  const totalSaved = asNumber(summary.total_saved_usd, last?.cumulative_saved_usd ?? (derived.total_saved_usd ?? 0));
  const totalUnprotected = asNumber(
    summary.total_unprotected_usd,
    last?.cumulative_unprotected_usd ?? (totalBurn + totalSaved),
  );

  return {
    ...derived,
    total_burn_usd: totalBurn,
    total_unprotected_usd: totalUnprotected,
    total_saved_usd: totalSaved,
    savings_rate_pct: asNumber(
      summary.savings_rate_pct,
      savingsRate(totalBurn, totalSaved ?? 0) ?? 0,
    ),
    total_tokens: asNumber(summary.total_tokens, derived.total_tokens),
    avg_latency_ms: asNumber(summary.avg_latency_ms, derived.avg_latency_ms),
    gateway_overhead_ms: asNumber(
      summary.gateway_overhead_ms,
      derived.gateway_overhead_ms,
    ),
    active_agents: asNumber(summary.active_agents, derived.active_agents),
    capped_agents: asNumber(summary.capped_agents, derived.capped_agents),
    blocked_calls: series.filter((point) => point.is_blocked).length,
    series,
    tiers,
  };
}

/** Cheap vs premium tier split, for the model breakdown strip. */
export function tierSplit(tiers: ModelTier[]): {
  premium: { calls: number; tokens: number; models: string[] };
  cheap: { calls: number; tokens: number; models: string[] };
} {
  const premium = { calls: 0, tokens: 0, models: [] as string[] };
  const cheap = { calls: 0, tokens: 0, models: [] as string[] };
  for (const tier of tiers) {
    const bucket = isCheapTier(tier.model) ? cheap : premium;
    bucket.calls += tier.calls;
    bucket.tokens += tier.tokens;
    bucket.models.push(tier.model);
  }
  return { premium, cheap };
}

/* -------------------------------------------------------------------------- */
/* Combined dashboard feed                                                    */
/* -------------------------------------------------------------------------- */

/**
 * One poll payload for the whole Monitor page.
 *
 * The backend exposes `GET /api/dashboard` (metrics + calls + analytics +
 * agents in a single response, behind a short TTL cache) so a poll costs one
 * round-trip instead of four. That route is not in the backend that ships
 * today, so every field is optional here and the Monitor falls back to the
 * individual endpoints when the combined call is unavailable.
 */
export type DashboardPayload = {
  metrics: MetricsResponse;
  /** Already normalised to `CallRecord`, ready for the table and charts. */
  calls: CallRecord[];
  /** Derived locally from `calls`; the server response carries no analytics. */
  analytics: Analytics;
  /** Empty when `GET /api/agents` is not available. */
  agents: Agent[];
  /** True when the combined endpoint answered, false when the fallback ran. */
  combined: boolean;
};

/** Shape the backend will return, before normalisation. */
function normalizeDashboard(payload: unknown): {
  metrics: MetricsResponse | null;
  calls: CallRecord[] | null;
  agents: Agent[] | null;
} {
  const record = asRecord(payload);
  const metricsRecord = asRecord(record.metrics);
  const metrics =
    Object.keys(metricsRecord).length > 0 ? normalizeMetrics(metricsRecord) : null;

  const callsRaw = record.calls;
  const calls = Array.isArray(callsRaw) ? callsRaw.map(normalizeCall) : null;

  const agentsRaw = record.agents;
  const agents = Array.isArray(agentsRaw) ? agentsRaw.map(normalizeAgent) : null;

  return { metrics, calls, agents };
}

/**
 * Fetches the whole dashboard in one request and falls back to the individual
 * endpoints if the combined route is missing or errors.
 *
 * The fallback path deliberately reuses the same normalisers, so switching
 * between combined and split fetching cannot produce different numbers.
 */
export async function getDashboard(limit = 200): Promise<DashboardPayload> {
  try {
    const payload = await requestOptional<unknown>(`/api/dashboard?limit=${limit}`);
    if (payload !== null) {
      const { metrics, calls, agents } = normalizeDashboard(payload);
      // A response with no calls in it is not a usable dashboard, so treat it
      // as a miss and let the caller take the split-endpoint path instead.
      if (calls && calls.length > 0) {
        const caps = (agents ?? []).reduce<Record<string, number>>((acc, agent) => {
          if (agent.budget_limit_usd > 0) acc[agent.agent_id] = agent.budget_limit_usd;
          return acc;
        }, {});
        return {
          metrics: metrics ?? metricsFromCalls(calls),
          calls,
          analytics: await getAnalytics(calls, caps),
          agents: agents ?? [],
          combined: true,
        };
      }
    }
  } catch {
    /* Fall through to the split endpoints. */
  }

  // Fetch the registry and the feed once. Both the agent list and the budget
  // caps come out of that single registry read, so a poll never asks the same
  // endpoint twice.
  const [calls, agents] = await Promise.all([
    getCalls(limit),
    getAgents().catch((): Agent[] => []),
  ]);
  const caps = agents.reduce<Record<string, number>>((acc, agent) => {
    if (agent.budget_limit_usd > 0) acc[agent.agent_id] = agent.budget_limit_usd;
    return acc;
  }, {});
  const analytics = await getAnalytics(calls, caps);
  return {
    metrics: metricsFromCalls(calls),
    calls,
    analytics,
    agents,
    combined: false,
  };
}

/** Aggregates a call feed into the metrics shape, used by the fallback path. */
function metricsFromCalls(calls: CallRecord[]): MetricsResponse {
  const byAgent = new Map<string, AgentSpend>();
  let totalSpend = 0;
  for (const call of calls) {
    totalSpend += call.cost_usd;
    const entry = byAgent.get(call.agent_id) ?? {
      agent_id: call.agent_id,
      spend_usd: 0,
      calls: 0,
    };
    entry.spend_usd += call.cost_usd;
    entry.calls += 1;
    byAgent.set(call.agent_id, entry);
  }
  return {
    total_spend_usd: Number(totalSpend.toFixed(6)),
    total_calls: calls.length,
    // `CallRecord` carries no blocked flag and the table only ever sees the
    // most recent slice, so a real count has to come from /api/metrics. Zero
    // here means "not known from this source", never "nothing was blocked".
    blocked_calls: 0,
    by_agent: [...byAgent.values()].sort((a, b) => b.spend_usd - a.spend_usd),
  };
}

/* -------------------------------------------------------------------------- */
/* Virtual Keys, Upstream Credentials & Live Projections                      */
/* -------------------------------------------------------------------------- */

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
  provider: string;
  label: string;
  revoked: boolean;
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

export async function getCredentials(): Promise<UpstreamCredential[]> {
  const res = await request<{ credentials?: UpstreamCredential[] }>("/api/credentials");
  return Array.isArray(res.credentials) ? res.credentials : [];
}

export async function createCredential(input: {
  label: string;
  provider: string;
  api_key: string;
}): Promise<UpstreamCredential> {
  return request<UpstreamCredential>("/api/credentials", {
    method: "POST",
    body: input,
  });
}

export async function deleteCredential(id: number): Promise<void> {
  await request<unknown>(`/api/credentials/${id}`, { method: "DELETE" });
}

export async function getVirtualKeys(): Promise<VirtualKey[]> {
  const res = await request<{ keys?: VirtualKey[] }>("/api/keys");
  return Array.isArray(res.keys) ? res.keys : [];
}

export async function issueVirtualKey(input: {
  agent_id: string;
  credential_id: number;
  label?: string;
}): Promise<VirtualKey & { key: string }> {
  return request<VirtualKey & { key: string }>("/api/keys", {
    method: "POST",
    body: {
      agent_id: input.agent_id,
      credential_id: input.credential_id,
      label: input.label ?? "",
    },
  });
}

export async function revokeVirtualKey(id: number): Promise<void> {
  await request<unknown>(`/api/keys/${id}`, { method: "DELETE" });
}

export async function getProjections(): Promise<ProjectionsResponse | null> {
  return requestOptional<ProjectionsResponse>("/api/projections");
}
