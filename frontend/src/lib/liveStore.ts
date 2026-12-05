import { useSyncExternalStore } from "react";
import {
  API_BASE_URL,
  getDashboard,
  getDemoStreamStatus,
  getWorkbenchMode,
  setWorkbenchMode,
  type Agent,
  type Analytics,
  type CallRecord,
  type StreamEvent,
} from "@/lib/api";

export type LiveTelemetryState = {
  analytics: Analytics | null;
  calls: CallRecord[];
  agents: Agent[];
  workbenchEnabled: boolean;
  workbenchBusy: boolean;
  continuousRunning: boolean;
  streamConnected: boolean;
  liveLogs: StreamEvent[];
};

let state: LiveTelemetryState = {
  analytics: null,
  calls: [],
  agents: [],
  workbenchEnabled: false,
  workbenchBusy: false,
  continuousRunning: false,
  streamConnected: false,
  liveLogs: [],
};

const listeners = new Set<() => void>();
let initialized = false;
let eventSource: EventSource | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function setState(updater: (prev: LiveTelemetryState) => LiveTelemetryState) {
  state = updater(state);
  emit();
}

function clockFromIso(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "--:--:--";
  return d.toLocaleTimeString("en-GB", { hour12: false });
}

export async function refreshDashboard(): Promise<void> {
  try {
    const payload = await getDashboard(200);
    setState((prev) => ({
      ...prev,
      calls: payload.calls.slice(0, 30),
      analytics: payload.analytics,
      agents: payload.agents,
    }));
  } catch {
    /* Next SSE event or manual retry recovers cleanly. */
  }
}

function scheduleRefresh() {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    void refreshDashboard();
  }, 250);
}

function handleStreamEvent(event: StreamEvent) {
  setState((prev) => {
    const nextLogs = [...prev.liveLogs, event].slice(-120);
    const nextWorkbench =
      event.workbench_enabled !== undefined
        ? event.workbench_enabled
        : prev.workbenchEnabled;
    const nextContinuous =
      event.continuous_running !== undefined
        ? event.continuous_running
        : prev.continuousRunning;

    if (event.type === "reset") {
      return {
        ...prev,
        workbenchEnabled: nextWorkbench,
        continuousRunning: nextContinuous,
        liveLogs: [event],
      };
    }

    if (event.type === "mode_changed") {
      return {
        ...prev,
        workbenchEnabled: nextWorkbench,
        continuousRunning: nextContinuous,
        liveLogs: nextLogs,
      };
    }

    // Optimistically update KPIs & counterfactual chart on every live call/block/downgrade
    const currentAnalytics = prev.analytics;
    let nextAnalytics = currentAnalytics;
    if (currentAnalytics) {
      const nextBurn = Number(
        (currentAnalytics.total_burn_usd + event.actual_cost_usd).toFixed(6),
      );
      const nextUnprotected = Number(
        (currentAnalytics.total_unprotected_usd + event.unprotected_cost_usd).toFixed(6),
      );
      const nextSaved = Number(
        ((currentAnalytics.total_saved_usd ?? 0) + event.saved_usd).toFixed(6),
      );
      const combined = nextBurn + nextSaved;
      const nextRate = combined > 0 ? Number(((nextSaved / combined) * 100).toFixed(2)) : 0;

      const nextPoint = {
        label: clockFromIso(event.timestamp),
        cumulative_actual_usd: nextBurn,
        cumulative_spend_usd: nextBurn,
        cumulative_saved_usd: nextSaved,
        cumulative_unprotected_usd: nextUnprotected,
        call_cost_usd: event.actual_cost_usd,
        unprotected_cost_usd: event.unprotected_cost_usd,
        is_blocked: event.type === "blocked",
      };

      nextAnalytics = {
        ...currentAnalytics,
        total_burn_usd: nextBurn,
        total_unprotected_usd: nextUnprotected,
        total_saved_usd: nextSaved,
        savings_rate_pct: nextRate,
        blocked_calls:
          currentAnalytics.blocked_calls + (event.type === "blocked" ? 1 : 0),
        series: [...currentAnalytics.series, nextPoint].slice(-100),
      };
    }

    return {
      ...prev,
      analytics: nextAnalytics,
      workbenchEnabled: nextWorkbench,
      liveLogs: nextLogs,
    };
  });

  scheduleRefresh();
}

function connectStream() {
  if (typeof window === "undefined" || typeof EventSource === "undefined") return;
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }

  const es = new EventSource(`${API_BASE_URL}/api/stream`);
  eventSource = es;

  es.onopen = () => {
    setState((prev) => ({ ...prev, streamConnected: true }));
  };

  es.onmessage = (msg) => {
    if (!msg.data) return;
    try {
      const parsed = JSON.parse(msg.data) as StreamEvent;
      handleStreamEvent(parsed);
    } catch {
      /* Ignore malformed keepalives. */
    }
  };

  es.onerror = () => {
    setState((prev) => ({ ...prev, streamConnected: false }));
    es.close();
    eventSource = null;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connectStream, 2000);
  };
}

function ensureInitialized() {
  if (initialized) return;
  initialized = true;
  void refreshDashboard();
  void getWorkbenchMode()
    .then(({ enabled }) => {
      setState((prev) => ({ ...prev, workbenchEnabled: enabled }));
    })
    .catch(() => {});
  void getDemoStreamStatus()
    .then(({ running }) => {
      setState((prev) => ({ ...prev, continuousRunning: running }));
    })
    .catch(() => {});
  connectStream();
}

export async function toggleWorkbenchMode(): Promise<void> {
  if (state.workbenchBusy) return;
  const target = !state.workbenchEnabled;
  setState((prev) => ({ ...prev, workbenchBusy: true }));
  try {
    const res = await setWorkbenchMode(target);
    setState((prev) => ({
      ...prev,
      workbenchEnabled: res.enabled,
      workbenchBusy: false,
    }));
  } catch {
    setState((prev) => ({ ...prev, workbenchBusy: false }));
  }
}

export function useLiveTelemetry(): LiveTelemetryState {
  ensureInitialized();
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => state,
  );
}
