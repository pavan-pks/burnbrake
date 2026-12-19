import { GITHUB_URL } from "@/lib/api";

export default function About() {
  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>About BurnBrake</h1>
          <p>Why we built an inline circuit breaker instead of another spend dashboard.</p>
        </div>
        <a href={GITHUB_URL} target="_blank" rel="noreferrer" className="btn btn-primary">
          GitHub repository
        </a>
      </header>

      <section className="grid-2">
        <div className="panel stack">
          <h2>What problem it solves</h2>
          <p style={{ fontSize: "0.9375rem" }}>
            Giving an autonomous agent a raw OpenAI or Anthropic key is like handing over a blank check. Retry loops burn budgets in minutes, simple prompts default to frontier pricing, and leaked or prompt-injected keys get used for off-scope work.
          </p>
          <p style={{ fontSize: "0.9375rem" }}>
            BurnBrake sits inline on the inference path so caps, purpose checks, and loop breakers reject wasteful requests before the upstream provider bills you.
          </p>
        </div>

        <div className="panel stack">
          <h2>How it differs from existing tools</h2>
          <p style={{ fontSize: "0.9375rem" }}>
            LLM gateways like Portkey, Helicone, and LiteLLM already offer virtual keys, logging, and basic budgets. BurnBrake combines four specific controls in one self-hostable stack:
          </p>
          <ul style={{ paddingLeft: "20px", fontSize: "0.9rem", color: "var(--ink-muted)" }}>
            <li>Semantic loop breaking via pgvector cosine similarity and in-memory repeat cache</li>
            <li>Purpose-bound blocking (HTTP 403 OFF_SCOPE) tied to a virtual key</li>
            <li>Automatic frontier retry if a downgraded JSON or tool-call output fails validation</li>
            <li>3-node LangGraph cost autopsy with double-counting prevention</li>
          </ul>
        </div>
      </section>

      <section className="stack">
        <h2>Verified checks and scope</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Check</th>
                <th>Result</th>
                <th>Scope</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">pytest tests -v</td>
                <td className="mono">18 passed, 2 skipped</td>
                <td>In-memory DB and mocked LiteLLM; Postgres tests run in CI</td>
              </tr>
              <tr>
                <td className="mono">postgres-integration (CI)</td>
                <td className="mono">2 tests</td>
                <td>Runs against pgvector/pgvector:pg16 in GitHub Actions</td>
              </tr>
              <tr>
                <td className="mono">python tests/eval_gates.py</td>
                <td className="mono">100.0% (43 cases)</td>
                <td>Deterministic offline path for 403 guard, 429 cache, and fallback validator</td>
              </tr>
              <tr>
                <td className="mono">python tests/benchmark_proxy.py</td>
                <td className="mono">27/30 blocked, 8.73 ms median</td>
                <td>50-request in-process TestClient benchmark</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel stack">
        <h2>Credits and license</h2>
        <p style={{ fontSize: "0.9rem" }}>
          Built for the Zyrelyx Global AI Hackathon (Dec 2026) by Pavan (pavan-pks). Open-source stack: FastAPI, Uvicorn, Pydantic, LiteLLM, LangGraph, psycopg, pgvector, cryptography, Neon PostgreSQL, Google Gemini, Groq, React, Vite, Recharts, and react-markdown. Released under the MIT License.
        </p>
      </section>
    </div>
  );
}
