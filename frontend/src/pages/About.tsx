import { Link } from "react-router-dom";
import MetricCard from "@/components/MetricCard";
import SectionCard from "@/components/SectionCard";
import { IconConsole, IconGitHub, IconPower } from "@/components/Icons";
import { GITHUB_URL, PROXY_BASE_URL } from "@/lib/api";

const GATES = [
  { num: "01", name: "Virtual Key Vault", rule: "Fernet-encrypted custody", outcome: "401 if revoked" },
  { num: "02", name: "Kill Switch", rule: "Per-agent pause state", outcome: "429 if paused" },
  { num: "03", name: "Purpose Guard", rule: "allowed_purpose intent check", outcome: "403 OFF_SCOPE" },
  { num: "04", name: "Loop & Cap Breaker", rule: "Cache + pgvector + atomic cap", outcome: "429 at limit" },
  { num: "05", name: "Fast-Path Downgrade", rule: "Complexity tier + JSON/tool retry", outcome: "Mini or frontier" },
] as const;

export default function About() {
  return (
    <>
      <section className="card stack rise-in" style={{ padding: "26px 28px" }}>
        <div className="row-between">
          <div className="stack" style={{ maxWidth: 620, gap: 10 }}>
            <h1>About BurnBrake</h1>
            <p style={{ fontSize: "0.95rem", color: "var(--ink-secondary)" }}>
              Drop-in OpenAI-compatible proxy that enforces budgets, purpose limits, and semantic loop breakers before upstream billing happens.
            </p>
            <div className="row" style={{ marginTop: 4 }}>
              <Link to="/" className="btn btn-cyan">
                <IconConsole size={15} />
                <span>Manage Agents</span>
              </Link>
              <a href={GITHUB_URL} target="_blank" rel="noreferrer" className="btn">
                <IconGitHub size={15} />
                <span>GitHub Repository</span>
              </a>
            </div>
          </div>

          <div
            className="stack"
            style={{
              minWidth: 280,
              background: "var(--bg)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius-sm)",
              padding: "16px 18px",
              gap: 10,
            }}
          >
            <span className="pill">
              <IconPower size={13} />
              <span>Proxy base URL</span>
            </span>
            <code className="mono" style={{ fontSize: "0.82rem", color: "var(--neon-cyan)" }}>
              {PROXY_BASE_URL}
            </code>
            <span style={{ fontSize: "0.78rem", color: "var(--ink-muted)" }}>
              Swap <code className="mono">base_url</code> and pass a scoped{" "}
              <code className="mono">bb_live_...</code> key.
            </span>
          </div>
        </div>
      </section>

      <section className="grid-4" aria-label="Verified benchmarks">
        <MetricCard
          label="Gate Eval (58 / 58)"
          value="100.0%"
          sub="0.0% FP on curated + paraphrased analytics set"
          accent="cyan"
        />
        <MetricCard
          label="Stress Test (5 / 5)"
          value="$0.00"
          sub="Overshoot across 20-thread burst, stream & fail-mode"
          accent="lime"
        />
        <MetricCard
          label="Inline Block Latency"
          value="9.67 ms"
          sub="Median live Uvicorn block (84.3% spend saved)"
          accent="coral"
        />
        <MetricCard
          label="Automated Tests"
          value="46 + 6"
          sub="46 passed, 2 skipped (pytest) · 6 passed (Vitest)"
          accent="cyan"
        />
      </section>

      <SectionCard
        title="Five pre-dispatch firewall gates"
        subtitle="Enforced identically across both streaming (SSE) and non-streaming requests."
        right={
          <span className="mono muted" style={{ fontSize: "0.78rem" }}>
            POST /proxy/v1/chat/completions
          </span>
        }
      >
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Gate</th>
                <th>Stage</th>
                <th>Mechanism</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {GATES.map((g) => (
                <tr key={g.num}>
                  <td className="mono" style={{ color: "var(--neon-cyan)", fontWeight: 600 }}>
                    {g.num}
                  </td>
                  <td style={{ color: "var(--ink)", fontWeight: 500 }}>{g.name}</td>
                  <td>{g.rule}</td>
                  <td>
                    <span className="pill pill-coral mono">{g.outcome}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>

      <section className="grid-2">
        <SectionCard title="What problem it solves">
          <p style={{ fontSize: "0.9rem" }}>
            Giving an autonomous agent a raw OpenAI or Anthropic key is like handing over a blank check. Retry loops burn budgets in minutes, simple prompts default to frontier pricing, and leaked or prompt-injected keys get used for off-scope work.
          </p>
          <p style={{ fontSize: "0.9rem" }}>
            BurnBrake sits inline on the inference path so caps, purpose checks, and loop breakers reject wasteful requests before the upstream provider bills you.
          </p>
        </SectionCard>

        <SectionCard title="How it differs from existing tools">
          <p style={{ fontSize: "0.9rem" }}>
            LLM gateways like Portkey, Helicone, and LiteLLM already offer virtual keys, logging, and basic budgets. BurnBrake combines four specific controls in one self-hostable stack:
          </p>
          <ul style={{ paddingLeft: 20, fontSize: "0.88rem", color: "var(--ink-secondary)" }}>
            <li>Semantic loop breaking via pgvector cosine similarity and in-memory repeat cache</li>
            <li>Purpose-bound blocking (HTTP 403 OFF_SCOPE) tied to a virtual key</li>
            <li>Automatic frontier retry if a downgraded JSON or tool-call output fails validation</li>
            <li>3-node LangGraph cost autopsy with double-counting prevention</li>
          </ul>
        </SectionCard>
      </section>

      <SectionCard title="Credits and license">
        <p style={{ fontSize: "0.88rem" }}>
          Built for the Zyrelyx Global AI Hackathon (Dec 2026) by Pavan (pavan-pks). Open-source stack: FastAPI, Uvicorn, Pydantic, LiteLLM, LangGraph, psycopg, pgvector, cryptography, Neon PostgreSQL, Google Gemini, Groq, React, Vite, Recharts, React Flow, and react-markdown. Released under the MIT License.
        </p>
      </SectionCard>
    </>
  );
}
