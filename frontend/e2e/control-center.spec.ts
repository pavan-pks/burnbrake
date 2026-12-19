import { expect, test, type Page } from "@playwright/test";

const MOCK_AGENTS = [
  {
    agent_id: "sql-analyst",
    is_paused: false,
    budget_limit_usd: 15.0,
    rate_limit_rpm: 30,
    breaker_enabled: true,
    auto_downgrade: true,
    circuit_tripped: false,
    allowed_purpose: "SQL analytics and read-only BI queries",
    spend_usd: 2.5,
    calls_count: 18,
    blocked_count: 2,
  },
];

const MOCK_ANALYTICS = {
  summary: {
    total_unprotected_usd: 4.5,
    total_spend_usd: 2.5,
    total_saved_usd: 2.0,
    savings_rate_pct: 44.4,
    total_tokens: 42000,
    avg_latency_ms: 142.0,
    total_calls: 18,
    blocked_calls: 2,
  },
  by_model: [{ model: "gpt-4o-mini", calls: 18, spend_usd: 2.5 }],
  timeseries: [
    {
      index: 1,
      timestamp: "2026-12-18T10:00:00Z",
      cumulative_actual_usd: 2.5,
      cumulative_unprotected_usd: 4.5,
      cumulative_saved_usd: 2.0,
      model: "gpt-4o-mini",
      is_blocked: false,
    },
  ],
};

const MOCK_PROJECTIONS = {
  fleet: {
    current_spend_usd: 2.5,
    budget_limit_usd: 15.0,
    remaining_budget_usd: 12.5,
    burn_rate_per_hour: 1.25,
    projected_24h_usd: 30.0,
    projected_30d_usd: 900.0,
    hours_to_cap_exhaustion: 10.0,
  },
  by_agent: {
    "sql-analyst": {
      current_spend_usd: 2.5,
      budget_limit_usd: 15.0,
      remaining_budget_usd: 12.5,
      burn_rate_per_hour: 1.25,
      projected_24h_usd: 30.0,
      projected_30d_usd: 900.0,
      hours_to_cap_exhaustion: 10.0,
    },
  },
};

async function installApiMocks(page: Page) {
  let agentsState = MOCK_AGENTS.map((a) => ({ ...a }));
  let creds: Array<{ id: number; label: string; provider: string; key_hint: string }> = [];
  let vkeys: Array<{
    id: number;
    key_prefix: string;
    agent_id: string;
    credential_id: number;
    provider: string;
    label: string;
    revoked: boolean;
  }> = [];

  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();

    if (path === "/api/stream") {
      return route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: "event: ping\ndata: {}\n\n",
      });
    }
    if (path === "/api/workbench/mode") {
      return route.fulfill({ json: { enabled: true } });
    }
    if (path === "/api/demo/stream/status") {
      return route.fulfill({ json: { running: false, speed: "1x", run_id: null } });
    }
    if (path === "/api/dashboard") {
      return route.fulfill({
        json: {
          analytics: MOCK_ANALYTICS,
          agents: agentsState,
          calls: [
            {
              id: 1,
              agent_id: "sql-analyst",
              task_id: "t1",
              prompt: "SELECT count(*) FROM invoices;",
              model: "gpt-4o-mini",
              tokens_in: 120,
              tokens_out: 30,
              cost_usd: 0.002,
              unprotected_cost_usd: 0.02,
              saved_usd: 0.018,
              is_blocked: false,
              latency_ms: 112,
              timestamp: "2026-12-18T10:00:00Z",
            },
          ],
        },
      });
    }
    if (path === "/api/agents") {
      return route.fulfill({ json: { agents: agentsState } });
    }
    if (path.startsWith("/api/policies/") && method === "PUT") {
      const targetId = path.split("/").pop() || "";
      const body = req.postDataJSON() as {
        budget_limit_usd: number;
        rate_limit_rpm: number;
        allowed_purpose?: string;
      };
      agentsState = agentsState.map((a) =>
        a.agent_id === targetId
          ? {
              ...a,
              budget_limit_usd: body.budget_limit_usd,
              rate_limit_rpm: body.rate_limit_rpm,
              allowed_purpose: body.allowed_purpose ?? a.allowed_purpose,
            }
          : a,
      );
      return route.fulfill({ json: agentsState.find((a) => a.agent_id === targetId) ?? {} });
    }
    if (path === "/api/analytics") {
      return route.fulfill({ json: MOCK_ANALYTICS });
    }
    if (path === "/api/calls") {
      return route.fulfill({
        json: {
          calls: [
            {
              id: 1,
              agent_id: "sql-analyst",
              task_id: "t1",
              prompt: "SELECT count(*) FROM invoices;",
              model: "gpt-4o-mini",
              tokens_in: 120,
              tokens_out: 30,
              cost_usd: 0.002,
              unprotected_cost_usd: 0.02,
              saved_usd: 0.018,
              is_blocked: false,
              latency_ms: 112,
              timestamp: "2026-12-18T10:00:00Z",
            },
          ],
        },
      });
    }
    if (path === "/api/projections") {
      return route.fulfill({ json: MOCK_PROJECTIONS });
    }
    if (path === "/api/credentials" && method === "GET") {
      return route.fulfill({ json: { credentials: creds } });
    }
    if (path === "/api/credentials" && method === "POST") {
      const body = req.postDataJSON() as { label: string; provider: string; api_key: string };
      const created = {
        id: 101,
        label: body.label,
        provider: body.provider,
        key_hint: `...${body.api_key.slice(-4)}`,
      };
      creds = [created];
      return route.fulfill({ json: created });
    }
    if (path === "/api/keys" && method === "GET") {
      return route.fulfill({ json: { keys: vkeys } });
    }
    if (path === "/api/keys" && method === "POST") {
      const body = req.postDataJSON() as { agent_id: string; credential_id: number };
      const created = {
        id: 201,
        key: "bb_live_e2e_secret_token_9999",
        key_prefix: "bb_live_e2e_",
        agent_id: body.agent_id,
        credential_id: body.credential_id,
        provider: "openai",
        label: "default",
        revoked: false,
      };
      vkeys = [created];
      return route.fulfill({ json: created });
    }
    if (path.startsWith("/api/keys/") && method === "DELETE") {
      vkeys = vkeys.map((k) => ({ ...k, revoked: true }));
      return route.fulfill({ json: { status: "revoked" } });
    }
    if (path.startsWith("/api/report/")) {
      return route.fulfill({ status: 404, json: { detail: "No report yet" } });
    }
    return route.fulfill({ json: {} });
  });
}

test("Control Center renders live projections and virtual key custody flow", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await installApiMocks(page);

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Live monitor" })).toBeVisible();
  await expect(page.getByText("$30.00 (10.0h cap)")).toBeVisible();
  await expect(page.getByText("$2.0000 (44.4%)")).toBeVisible();

  await page.goto("/agents");
  await expect(page.getByRole("heading", { name: /Virtual keys/i })).toBeVisible();
  await expect(page.getByText("SQL analytics and read-only BI queries")).toBeVisible();

  // Edit allowed_purpose inline on sql-analyst
  await page.getByRole("button", { name: "Edit limits" }).first().click();
  await page
    .getByLabel("Allowed purpose for sql-analyst")
    .fill("Read-only Postgres reporting only");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Read-only Postgres reporting only")).toBeVisible();

  // Store an encrypted Groq upstream credential
  await page.getByLabel("Upstream provider").selectOption("groq");
  await page.getByLabel("Upstream API key").fill("gsk_upstream_e2e_1234");
  await page.getByRole("button", { name: "Store key" }).click();

  // Issue a bb_live_ virtual key
  await expect(page.getByRole("button", { name: "Issue bb_live_ key" })).toBeEnabled();
  await page.getByRole("button", { name: "Issue bb_live_ key" }).click();
  await expect(page.getByText("bb_live_e2e_secret_token_9999")).toBeVisible();

  // Revoke the issued key
  await page.getByRole("button", { name: "Revoke" }).click();
  await expect(page.getByText("Revoked")).toBeVisible();

  // Smoke-check secondary routes render cleanly
  await page.goto("/routing");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  await page.goto("/audit");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  expect(pageErrors).toEqual([]);
});
