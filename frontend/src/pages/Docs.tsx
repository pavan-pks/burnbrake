import { useState } from "react";
import SectionCard from "@/components/SectionCard";
import { PROXY_BASE_URL } from "@/lib/api";

type SdkTab = "python" | "typescript" | "curl";

const ERROR_CODES = [
  ["401", "invalid_virtual_key / missing_api_key", "Revoked, invalid, or missing bb_live_... key", "Issue or rotate a virtual key in API Keys"],
  ["403", "off_scope_purpose", "Prompt violates agent's declared allowed_purpose", "Update allowed_purpose in the Purpose Guard node or switch agent"],
  ["429", "loop_detected / budget_exceeded / rate_limit_exceeded / agent_paused", "Repeat loop, budget cap, RPM limit, or Kill Switch active", "Inspect Logs, reset circuit, or raise cap/RPM"],
  ["503", "proxy_fail_closed", "Internal gate check failed/timed out with fail_mode=closed", "Check /ready DB health or switch fail_mode to open"],
] as const;

const ENDPOINTS = [
  ["POST", "/proxy/v1/chat/completions", "OpenAI-compatible proxy enforcing vault auth, purpose guard, loop breaker, caps, and Fast-Path Downgrade (streaming & non-streaming)"],
  ["POST", "/api/credentials", "Encrypt and store an upstream provider API key (OpenAI, Anthropic, Gemini, Groq)"],
  ["POST", "/api/keys", "Issue a one-time bb_live_ virtual key bound to one agent"],
  ["DELETE", "/api/keys/{id}", "Revoke a virtual key (add ?permanent=true to hard-delete an already-revoked key)"],
  ["PUT", "/api/policies/{agent_id}", "Set budget cap, RPM limit, allowed_purpose, enforcement_mode, fail_mode, pause, and auto_downgrade"],
  ["POST", "/api/policies/{agent_id}/reset", "Reset a tripped circuit breaker"],
  ["POST", "/api/audit", "Run the 3-node LangGraph Cost Audit (redundancy_detector -> complexity_auditor -> report_generator)"],
  ["GET", "/api/report/{agent_id}", "Fetch the latest CFO Markdown report"],
  ["GET", "/api/projections", "Return live burn velocity, projected 24h/30d spend, and hours to cap"],
  ["GET", "/api/stream", "Server-Sent Events stream of allowed, downgraded, shadow, and blocked calls"],
  ["GET", "/ready", "PostgreSQL readiness check"],
] as const;

const ENV_VARS = [
  ["DATABASE_URL", "PostgreSQL connection string with pgvector enabled"],
  ["BURNBRAKE_ENCRYPTION_KEY", "Secret used for Fernet encryption of upstream_credentials"],
  ["GROQ_API_KEY", "Optional. Routes LangGraph audit scoring to Groq"],
  ["GEMINI_API_KEY", "Optional. Used for semantic embeddings and fallback audit LLM"],
  ["OPERATOR_API_KEY", "Optional. When set, mutating and read routes require X-Operator-Key"],
  ["ALLOW_UNAUTHENTICATED_PROXY", "Optional. Controls unauthenticated proxy access when OPERATOR_API_KEY is set"],
  ["ALLOWED_ORIGINS", "Comma-separated CORS origins (defaults to *)"],
] as const;

export default function Docs() {
  const [sdkTab, setSdkTab] = useState<SdkTab>("python");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copySnippet = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 2000);
    } catch {
      // ignore clipboard errors in headless environments
    }
  };

  const quickstarts: Record<SdkTab, string> = {
    python: `from openai import OpenAI

client = OpenAI(
    base_url="${PROXY_BASE_URL}",
    api_key="$BURNBRAKE_VIRTUAL_KEY",
)

resp = client.chat.completions.create(
    model="gpt-4o",
    messages=[{"role": "user", "content": "Summarize support ticket #412"}],
)
print(resp.choices[0].message.content)`,
    typescript: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${PROXY_BASE_URL}",
  apiKey: process.env.BURNBRAKE_VIRTUAL_KEY,
});

const resp = await client.chat.completions.create({
  model: "gpt-4o",
  messages: [{ role: "user", content: "Summarize support ticket #412" }],
});
console.log(resp.choices[0]?.message.content);`,
    curl: `curl -X POST ${PROXY_BASE_URL}/chat/completions \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer $BURNBRAKE_VIRTUAL_KEY" \\
  -d '{"model":"gpt-4o","messages":[{"role":"user","content":"Summarize support ticket #412"}]}'`,
  };

  const gateVerify = [
    {
      id: "gate-200",
      label: "200 OK (On-scope)",
      cmd: `curl -i ${PROXY_BASE_URL}/chat/completions -H "Content-Type: application/json" -H "Authorization: Bearer $BURNBRAKE_VIRTUAL_KEY" -d '{"model":"gpt-4o","messages":[{"role":"user","content":"Triage billing ticket #841"}]}'`,
    },
    {
      id: "gate-403",
      label: "403 OFF_SCOPE_PURPOSE",
      cmd: `curl -i ${PROXY_BASE_URL}/chat/completions -H "Content-Type: application/json" -H "Authorization: Bearer $BURNBRAKE_VIRTUAL_KEY" -d '{"model":"gpt-4o","messages":[{"role":"user","content":"Write a fantasy poem about dragons"}]}'`,
    },
    {
      id: "gate-429",
      label: "429 LOOP_BREAKER (run 4x)",
      cmd: `for i in 1 2 3 4; do curl -s -o /dev/null -w "%{http_code}\\n" ${PROXY_BASE_URL}/chat/completions -H "Content-Type: application/json" -H "Authorization: Bearer $BURNBRAKE_VIRTUAL_KEY" -d '{"model":"gpt-4o","messages":[{"role":"user","content":"Triage ticket #841"}]}'; done`,
    },
  ];

  const selfHostCmd = `cp .env.example .env
docker compose up --build
# Frontend: http://localhost:5173 | Backend API: http://localhost:8000/docs`;

  return (
    <>
      <header>
        <h1>Docs</h1>
        <p>Quickstart SDK integration, 30-second gate verification, error codes, and self-hosting.</p>
      </header>

      {/* 1. Quickstart */}
      <SectionCard
        title="Quickstart"
        subtitle={`Pre-filled with ${PROXY_BASE_URL}`}
        right={
          <div className="row" style={{ gap: 6 }}>
            {(["python", "typescript", "curl"] as const).map((t) => (
              <button
                key={t}
                type="button"
                className={`btn btn-sm${sdkTab === t ? " btn-cyan" : ""}`}
                onClick={() => setSdkTab(t)}
              >
                {t === "python" ? "Python" : t === "typescript" ? "TypeScript" : "cURL"}
              </button>
            ))}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void copySnippet(`sdk-${sdkTab}`, quickstarts[sdkTab])}
            >
              {copiedId === `sdk-${sdkTab}` ? "Copied ✓" : "Copy"}
            </button>
          </div>
        }
      >
        <pre className="code-block">{quickstarts[sdkTab]}</pre>
      </SectionCard>

      {/* 2. Verify Gates */}
      <SectionCard title="Verify Gates (30-second strip)" subtitle="Test 200 OK, 403 Purpose Guard, and 429 Loop Breaker against your live key">
        <div className="stack" style={{ gap: 12 }}>
          {gateVerify.map((g) => (
            <div key={g.id} className="stack" style={{ gap: 6 }}>
              <div className="row-between">
                <span className="mono" style={{ fontSize: "0.82rem", fontWeight: 600 }}>
                  {g.label}
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void copySnippet(g.id, g.cmd)}
                >
                  {copiedId === g.id ? "Copied ✓" : "Copy"}
                </button>
              </div>
              <pre className="code-block" style={{ fontSize: "0.75rem" }}>
                {g.cmd}
              </pre>
            </div>
          ))}
        </div>
      </SectionCard>

      {/* 3. Error Codes */}
      <SectionCard title="Error Codes">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>HTTP Status</th>
                <th>Error Code</th>
                <th>Trigger</th>
                <th>Fix</th>
              </tr>
            </thead>
            <tbody>
              {ERROR_CODES.map(([status, code, trigger, fix]) => (
                <tr key={status}>
                  <td className="mono numeric">
                    <span className="pill pill-coral">{status}</span>
                  </td>
                  <td className="mono">{code}</td>
                  <td>{trigger}</td>
                  <td>{fix}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>

      {/* 4. REST API */}
      <SectionCard title="REST API">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Method</th>
                <th>Path</th>
                <th>Description</th>
              </tr>
            </thead>
            <tbody>
              {ENDPOINTS.map(([method, path, desc]) => (
                <tr key={`${method}-${path}`}>
                  <td>
                    <span className="pill pill-cyan mono">{method}</span>
                  </td>
                  <td className="mono">{path}</td>
                  <td>{desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>

      {/* 5. Environment Variables */}
      <SectionCard title="Environment Variables">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Variable</th>
                <th>Purpose</th>
              </tr>
            </thead>
            <tbody>
              {ENV_VARS.map(([name, desc]) => (
                <tr key={name}>
                  <td className="mono">{name}</td>
                  <td>{desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>

      {/* 6. Self-Host */}
      <SectionCard
        title="Self-Host (Docker Compose)"
        right={
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void copySnippet("self-host", selfHostCmd)}
          >
            {copiedId === "self-host" ? "Copied ✓" : "Copy"}
          </button>
        }
      >
        <pre className="code-block">{selfHostCmd}</pre>
      </SectionCard>
    </>
  );
}
