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
  // The backend clamps limit to <= 200.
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

/* -------------------------------------------------------------------------- */
/* Analytics                                                                  */
/* -------------------------------------------------------------------------- */

/** One point on the cumulative burn / prevented-spend time series. */
export type TelemetryPoint = {
  /** ISO timestamp of the call that closed this bucket. */
  t: string;
  /** Running total of real spend up to and including this call. */
  burn_usd: number;
  /** Running total of money BurnBrake prevented, or null when unavailable. */
  prevented_usd: number | null;
  calls: number;
};

export type ModelTier = {
  model: string;
  calls: number;
  tokens: number;
  spend_usd: number;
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
  prevented_usd: number | null;
  savings_rate_pct: number | null;
  total_tokens: number;
  avg_latency_ms: number;
  series: TelemetryPoint[];
  tiers: ModelTier[];
  by_agent: AgentBudgetRow[];
  /** Per-agent caps, when the `agents` endpoint supplies them. */
  caps: Record<string, number>;
};

export type AnalyticsPayload = {
  total_burn_usd: number;
  prevented_usd: number | null;
  savings_rate_pct: number | null;
  total_tokens: number;
  avg_latency_ms: number;
  series: TelemetryPoint[];
  tiers: ModelTier[];
  by_agent: AgentBudgetRow[];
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
    share_calls: asNumber(record.share_calls),
    share_tokens: asNumber(record.share_tokens),
  };
}

function normalizeSeriesPoint(payload: unknown): TelemetryPoint {
  const record = asRecord(payload);
  return {
    t: asString(record.t),
    burn_usd: asNumber(record.burn_usd),
    prevented_usd:
      record.prevented_usd === null || record.prevented_usd === undefined
        ? null
        : asNumber(record.prevented_usd),
    calls: asNumber(record.calls),
  };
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

  let running = 0;
  const series: TelemetryPoint[] = ordered.map((call, index) => {
    const tokens = call.tokens_in + call.tokens_out;
    totalTokens += tokens;
    if (call.latency_ms > 0) {
      latencySum += call.latency_ms;
      latencyCount += 1;
    }
    running += call.cost_usd;

    const agent = byAgent.get(call.agent_id) ?? {
      agent_id: call.agent_id,
      spend_usd: 0,
      calls: 0,
      cap_usd: 0,
    };
    agent.spend_usd += call.cost_usd;
    agent.calls += 1;
    byAgent.set(call.agent_id, agent);

    const tier = byTier.get(call.model) ?? {
      model: call.model,
      calls: 0,
      tokens: 0,
      spend_usd: 0,
      share_calls: 0,
      share_tokens: 0,
    };
    tier.calls += 1;
    tier.tokens += tokens;
    tier.spend_usd += call.cost_usd;
    byTier.set(call.model, tier);

    return {
      t: call.timestamp,
      burn_usd: Number(running.toFixed(6)),
      prevented_usd: null,
      calls: index + 1,
    };
  });

  const totalCalls = ordered.length;
  const tiers = Array.from(byTier.values())
    .map((tier) => ({
      ...tier,
      share_calls: totalCalls > 0 ? (tier.calls / totalCalls) * 100 : 0,
      share_tokens: totalTokens > 0 ? (tier.tokens / totalTokens) * 100 : 0,
    }))
    .sort((a, b) => b.tokens - a.tokens);

  const caps = capsOverride ?? (await loadCaps());

  return {
    total_burn_usd: Number(running.toFixed(6)),
    prevented_usd: null,
    savings_rate_pct: null,
    total_tokens: totalTokens,
    avg_latency_ms: latencyCount > 0 ? latencySum / latencyCount : 0,
    series,
    tiers,
    by_agent: Array.from(byAgent.values()).map((row) => ({
      ...row,
      cap_usd: caps[row.agent_id] ?? 0,
    })),
    caps,
  };
}

/** Per-agent budget caps, if the gateway endpoint supplies them. */
async function loadCaps(): Promise<Record<string, number>> {
  try {
    const registry = await getAgentRegistry();
    return registry.reduce<Record<string, number>>((acc, agent) => {
      if (agent.budget_cap_usd > 0) acc[agent.agent_id] = agent.budget_cap_usd;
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
 * Prefers a real analytics endpoint and falls back to derivation.
 * When `/api/analytics` ships, its numbers win with no UI change.
 */
export async function getAnalytics(
  calls?: CallRecord[],
  caps?: Record<string, number>,
): Promise<Analytics> {
  const source = calls ?? (await getCalls(200));
  const payload = await requestOptional<unknown>("/api/analytics");
  if (payload !== null) {
    const record = asRecord(payload);
    const derived = await deriveAnalytics(source, caps);
    return {
      ...derived,
      total_burn_usd: asNumber(record.total_burn_usd, derived.total_burn_usd),
      prevented_usd:
        record.prevented_usd === undefined || record.prevented_usd === null
          ? derived.prevented_usd
          : asNumber(record.prevented_usd),
      savings_rate_pct:
        record.savings_rate_pct === undefined || record.savings_rate_pct === null
          ? derived.savings_rate_pct
          : asNumber(record.savings_rate_pct),
      total_tokens: asNumber(record.total_tokens, derived.total_tokens),
      avg_latency_ms: asNumber(record.avg_latency_ms, derived.avg_latency_ms),
      series: asArray(record.series).length
        ? asArray(record.series).map(normalizeSeriesPoint)
        : derived.series,
      tiers: asArray(record.tiers).length
        ? asArray(record.tiers).map(normalizeTier)
        : derived.tiers,
    };
  }

  // No analytics endpoint on this backend: derive everything from the feed.
  return deriveAnalytics(source, caps);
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
          if (agent.budget_cap_usd > 0) acc[agent.agent_id] = agent.budget_cap_usd;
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
    if (agent.budget_cap_usd > 0) acc[agent.agent_id] = agent.budget_cap_usd;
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
