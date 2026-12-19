import { Link } from "react-router-dom";
import { GITHUB_URL } from "@/lib/api";

const GATES = [
  { num: "01", name: "Virtual key vault", outcome: "HTTP 401 if revoked" },
  { num: "02", name: "Kill switch", outcome: "HTTP 429 if paused" },
  { num: "03", name: "Purpose guard", outcome: "HTTP 403 off-scope" },
  { num: "04", name: "Loop and cap breaker", outcome: "HTTP 429 at limit" },
  { num: "05", name: "Downgrade and fallback", outcome: "Mini tier or frontier retry" },
] as const;

export default function Home() {
  return (
    <div className="page">
      <section className="hero">
        <div>
          <h1>Stop runaway AI spend before billing</h1>
          <p className="hero-lead">
            An OpenAI-compatible proxy that enforces budgets, purpose limits, and loop breakers.
          </p>
          <div className="hero-actions">
            <Link to="/console" className="btn btn-primary">
              Open Console
            </Link>
            <Link to="/docs" className="btn">
              Read Docs
            </Link>
          </div>
        </div>

        <div className="panel stack" aria-label="Inline request gate sequence">
          <div className="row-between">
            <h3>Inline proxy pipeline</h3>
            <span className="mono muted" style={{ fontSize: "0.8rem" }}>
              /proxy/v1/chat/completions
            </span>
          </div>
          {GATES.map((gate) => (
            <div
              key={gate.num}
              className="row-between"
              style={{
                paddingTop: "10px",
                borderTop: "1px solid var(--line)",
                fontSize: "0.875rem",
              }}
            >
              <div className="row">
                <span className="mono" style={{ color: "var(--signal)", fontWeight: 500 }}>
                  {gate.num}
                </span>
                <span style={{ fontWeight: 500, color: "var(--ink)" }}>{gate.name}</span>
              </div>
              <span className="mono muted" style={{ fontSize: "0.78rem" }}>
                {gate.outcome}
              </span>
            </div>
          ))}
        </div>
      </section>

      <section className="grid-3" aria-label="Three-step setup">
        <div className="panel stack">
          <h3>1. Add provider key</h3>
          <p style={{ fontSize: "0.9rem" }}>
            Encrypt your OpenAI, Anthropic, Gemini, or Groq key server-side with Fernet.
          </p>
        </div>
        <div className="panel stack">
          <h3>2. Set guardrails</h3>
          <p style={{ fontSize: "0.9rem" }}>
            Define a dollar cap, requests per minute, allowed purpose, and auto-downgrade rule per agent.
          </p>
        </div>
        <div className="panel stack">
          <h3>3. Swap base URL</h3>
          <p style={{ fontSize: "0.9rem" }}>
            Receive a scoped virtual key and proxy URL ready for any OpenAI SDK or cURL client.
          </p>
        </div>
      </section>

      <section className="panel stack" aria-labelledby="bench-heading">
        <div className="row-between">
          <h2 id="bench-heading">Verified test results</h2>
          <Link to="/about" className="btn btn-sm">
            Methodology
          </Link>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Suite</th>
                <th>Measured result</th>
                <th>Command</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Purpose guard (403)</td>
                <td className="numeric mono">100.0% precision / 0.0% false positive (20 cases)</td>
                <td className="mono">python tests/eval_gates.py</td>
              </tr>
              <tr>
                <td>Loop breaker (429)</td>
                <td className="numeric mono">27 / 30 retries blocked, 8.73 ms median</td>
                <td className="mono">python tests/benchmark_proxy.py</td>
              </tr>
              <tr>
                <td>Backend test suite</td>
                <td className="numeric mono">18 passed, 2 pgvector CI integration tests</td>
                <td className="mono">pytest tests -v</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel row-between">
        <div className="stack" style={{ gap: "6px" }}>
          <h2>Multi-agent cost autopsy</h2>
          <p style={{ fontSize: "0.9375rem" }}>
            Run the 3-node LangGraph workflow to flag duplicate loops and overprovisioned models for finance review.
          </p>
        </div>
        <div className="row">
          <Link to="/audit" className="btn btn-primary">
            Open Audit
          </Link>
          <a href={GITHUB_URL} target="_blank" rel="noreferrer" className="btn">
            View Source
          </a>
        </div>
      </section>
    </div>
  );
}
