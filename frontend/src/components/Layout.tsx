import { useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { GITHUB_URL, PROXY_BASE_URL, getOperatorKey, setOperatorKey } from "@/lib/api";

const NAV_ITEMS = [
  { to: "/", label: "Overview" },
  { to: "/console", label: "Gateway Console" },
  { to: "/audit", label: "Multi-Agent Audit" },
  { to: "/docs", label: "Docs" },
  { to: "/about", label: "About" },
] as const;

export default function Layout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const [opKey, setOpKey] = useState(() => getOperatorKey());

  const onOpKeyChange = (val: string) => {
    setOpKey(val);
    setOperatorKey(val);
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div>
          <Link to="/" className="sidebar-brand">
            <img src="/favicon.svg" alt="" width={24} height={24} />
            <span>BurnBrake</span>
          </Link>

          <nav className="sidebar-nav" aria-label="Primary">
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                aria-current={pathname === item.to ? "page" : undefined}
                className={`sidebar-link${pathname === item.to ? " active" : ""}`}
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>

        <div className="sidebar-foot">
          <div style={{ fontSize: "0.75rem", color: "var(--ink-muted)" }}>
            Proxy Endpoint
          </div>
          <div
            className="mono truncate"
            style={{ fontSize: "0.75rem", color: "var(--neon-cyan)" }}
            title={PROXY_BASE_URL}
          >
            {PROXY_BASE_URL}
          </div>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noreferrer"
            className="btn btn-sm"
            style={{ marginTop: 6 }}
          >
            GitHub Repository
          </a>
        </div>
      </aside>

      <div className="main-wrap">
        <header className="topbar">
          <div className="row">
            <span className="pill">Control plane</span>
            <span className="mono muted" style={{ fontSize: "0.78rem" }}>
              Inline AI spend firewall
            </span>
          </div>
          <div className="row">
            <input
              type="password"
              aria-label="Operator API Key"
              placeholder="X-Operator-Key (if set)"
              value={opKey}
              onChange={(e) => onOpKeyChange(e.target.value)}
              className="input mono"
              style={{ width: 190, minHeight: 30, padding: "4px 10px", fontSize: "0.78rem" }}
            />
            <Link to="/docs" className="btn btn-sm">
              Docs
            </Link>
            <Link to="/console" className="btn btn-sm btn-cyan">
              Open Console
            </Link>
          </div>
        </header>

        <main className="main-content">{children}</main>
      </div>
    </div>
  );
}
