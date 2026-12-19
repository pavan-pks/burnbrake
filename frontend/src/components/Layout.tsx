import { type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { GITHUB_URL } from "@/lib/api";

const NAV_LINKS = [
  { to: "/", label: "Home" },
  { to: "/console", label: "Console" },
  { to: "/audit", label: "Audit" },
  { to: "/docs", label: "Docs" },
  { to: "/about", label: "About" },
] as const;

export default function Layout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();

  return (
    <div>
      <a className="skip-link" href="#main">
        Skip to content
      </a>

      <header className="site-header">
        <div className="container site-header-inner">
          <Link to="/" className="brand">
            <img src="/favicon.svg" alt="" width={24} height={24} />
            <span>BurnBrake</span>
          </Link>

          <nav className="nav" aria-label="Primary">
            {NAV_LINKS.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                aria-current={pathname === item.to ? "page" : undefined}
                className={`nav-link${pathname === item.to ? " active" : ""}`}
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="header-actions">
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              className="btn btn-sm"
            >
              GitHub
            </a>
            <Link to="/console" className="btn btn-sm btn-primary">
              Open Console
            </Link>
          </div>
        </div>
      </header>

      <main id="main" className="container">
        {children}
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <div>
            <strong style={{ color: "var(--ink)" }}>BurnBrake</strong> — MIT License
          </div>
          <div className="footer-links">
            <Link to="/console">Console</Link>
            <Link to="/audit">Audit</Link>
            <Link to="/docs">Docs</Link>
            <Link to="/about">About</Link>
            <a href={GITHUB_URL} target="_blank" rel="noreferrer">
              GitHub
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
