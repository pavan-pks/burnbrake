import SectionCard from "@/components/SectionCard";
import { PROXY_BASE_URL } from "@/lib/api";

const ENDPOINTS = [
  ["POST", "/proxy/v1/chat/completions", "OpenAI-compatible proxy enforcing vault auth, purpose guard, loop breaker, caps, and fallback (streaming & non-streaming)"],
  ["POST", "/api/credentials", "Encrypt and store an upstream provider API key (OpenAI, Anthropic, Gemini, Groq)"],
  ["POST", "/api/keys", "Issue a one-time bb_live_ virtual key bound to one agent"],
  ["DELETE", "/api/keys/{id}", "Revoke a virtual key immediately"],
  ["PUT", "/api/policies/{agent_id}", "Set budget cap, RPM limit, allowed_purpose, pause, and auto_downgrade"],
  ["POST", "/api/policies/{agent_id}/apply", "Apply recommended breaker and downgrade policy fixes"],
  ["POST", "/api/audit", "Run the 3-node LangGraph cost autopsy"],
  ["GET", "/api/report/{agent_id}", "Fetch the latest CFO Markdown report"],
  ["GET", "/api/projections", "Return live burn velocity, projected 24h/30d spend, and hours to cap"],
  ["GET", "/api/stream", "Server-Sent Events stream of allowed, downgraded, and blocked calls"],
  ["GET", "/ready", "PostgreSQL readiness check"],
] as const;

const ENV_VARS = [
  ["DATABASE_URL", "PostgreSQL connection string with pgvector enabled"],
  ["BURNBRAKE_ENCRYPTION_KEY", "Secret used for Fernet encryption of upstream_credentials"],
  ["GROQ_API_KEY", "Optional. Routes LangGraph audit scoring to groq/llama-3.1-8b-instant"],
  ["GEMINI_API_KEY", "Optional. Used for gemini-embedding-001 semantic embeddings"],
  ["OPERATOR_API_KEY", "Optional. When set, mutating routes require X-Operator-Key"],
  ["ALLOW_UNAUTHENTICATED_PROXY", "Optional. Controls unauthenticated proxy access when OPERATOR_API_KEY is set"],
  ["ALLOWED_ORIGINS", "Comma-separated CORS origins (defaults to *)"],
] as const;

export default function Docs() {
  return (
    <>
      <header>
        <h1>Docs</h1>
        <p>How to connect an app, clear demo data, and self-host BurnBrake.</p>
      </header>

      <SectionCard title="1. Quick start (Python OpenAI SDK)">
        <p style={{ fontSize: "0.88rem" }}>
          Store your provider key and issue a virtual key in the Console, then swap your client base URL and key.
        </p>
        <pre className="code-block">{`from openai import OpenAI

client = OpenAI(
    base_url="${PROXY_BASE_URL}",
    api_key="bb_live_your_virtual_key",
)

resp = client.chat.completions.create(
    model="gpt-4o",
    messages=[{"role": "user", "content": "Summarize ticket #412"}],
)
print(resp.choices[0].message.content)`}</pre>
      </SectionCard>

      <SectionCard title="2. Verify guardrails with cURL">
        <pre className="code-block">{`# Off-scope prompt returns HTTP 403 when allowed_purpose is configured
curl -i ${PROXY_BASE_URL}/chat/completions \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer bb_live_your_virtual_key" \\
  -d '{"model":"gpt-4o","messages":[{"role":"user","content":"Write a fantasy novel"}]}'

# Repeat the exact same prompt 4+ times within 5 minutes to trigger HTTP 429`}</pre>
      </SectionCard>

      <SectionCard title="3. Clear database / remove demo data">
        <p style={{ fontSize: "0.88rem" }}>
          If Neon still shows old rows from previous simulated runs, click Clear demo data in the Console, or run this SQL in Neon's SQL Editor to wipe all call logs, policies, and reports:
        </p>
        <pre className="code-block">{`TRUNCATE TABLE llm_calls, agent_policies, reports RESTART IDENTITY CASCADE;`}</pre>
      </SectionCard>

      <SectionCard title="REST API reference">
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

      <SectionCard title="Backend environment variables">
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
    </>
  );
}
