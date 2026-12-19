import { Link } from "react-router-dom";
import MetricCard from "@/components/MetricCard";
import SectionCard from "@/components/SectionCard";
import { IconAudit, IconConsole, IconDocs, IconGitHub, IconPower } from "@/components/Icons";
import { GITHUB_URL, PROXY_BASE_URL } from "@/lib/api";

const GATES = [
  { num: "01", name: "Virtual Key Vault", rule: "Fernet-encrypted custody", outcome: "401 if revoked" },
  { num: "02", name: "Kill Switch", rule: "Per-agent pause state", outcome: "429 if paused" },
  { num: "03", name: "Purpose Guard", rule: "allowed_purpose intent check", outcome: "403 OFF_SCOPE" },
  { num: "04", name: "Loop & Cap Breaker", rule: "Cache + pgvector + atomic cap", outcome: "429 at limit" },
  { num: "05", name: "Downgrade & Fallback", rule: "Complexity tier + JSON/tool retry", outcome: "Mini or frontier" },
] as const;

export default function Home() {
  return (
    <>
      <section className="card stack rise-in" style={{ padding: "28px 30px" }}>
        <div className="row-between">
          <div className="stack" style={{ maxWidth: 620, gap: 12 }}>
            <h1>Stop runaway AI spend before billing</h1>
            <p style={{ fontSize: "1rem", color: "var(--ink-secondary)" }}>
              Drop-in OpenAI-compatible proxy that enforces budgets, purpose limits, and semantic loop breakers before upstream dispatch.
            </p>
            <div className="row" style={{ marginTop: 6 }}>
              <Link to="/console" className="btn btn-cyan">
                <IconConsole size={15} />
                <span>Open Console</span>
              </Link>
              <Link to="/audit" className="btn">
                <IconAudit size={15} />
                <span>Multi-Agent Audit</span>
              </Link>
              <Link to="/docs" className="btn">
                <IconDocs size={15} />
                <span>Read Docs</span>
              </Link>
              <a href={GITHUB_URL} target="_blank" rel="noreferrer" className="btn">
                <IconGitHub size={15} />
                <span>GitHub</span>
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
          label="Purpose Guard (403)"
          value="100.0%"
          sub="Precision & recall on 20 eval cases"
          accent="cyan"
        />
        <MetricCard
          label="Loop Retries Blocked"
          value="27 / 30"
          sub="84.3% spend saved in 50-call benchmark"
          accent="lime"
        />
        <MetricCard
          label="Inline Block Latency"
          value="10.7 ms"
          sub="Median TestClient block time (11.9 ms p95)"
          accent="coral"
        />
        <MetricCard
          label="Automated Tests"
          value="24 Passed"
          sub="Plus 2 pgvector integration tests in CI"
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

      <section className="grid-3">
        <SectionCard title="1. Connect provider key">
          <p style={{ fontSize: "0.875rem" }}>
            Encrypt OpenAI, Anthropic, Gemini, or Groq API keys server-side with Fernet.
          </p>
        </SectionCard>
        <SectionCard title="2. Configure monitoring">
          <p style={{ fontSize: "0.875rem" }}>
            Set a dollar cap, RPM limit, allowed purpose, and auto-downgrade policy per agent.
          </p>
        </SectionCard>
        <SectionCard title="3. Issue virtual key">
          <p style={{ fontSize: "0.875rem" }}>
            Copy a scoped <code className="mono">bb_live_...</code> token and proxy URL with zero key exposure.
          </p>
        </SectionCard>
      </section>
    </>
  );
}
