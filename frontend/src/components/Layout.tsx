import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import BurnBrakeLogo from "@/components/BurnBrakeLogo";
import { GITHUB_URL, PROXY_BASE_URL, getOperatorKey, setOperatorKey } from "@/lib/api";
import {
  IconAbout,
  IconAudit,
  IconConsole,
  IconDocs,
  IconGitHub,
  IconMoon,
  IconOverview,
  IconPower,
  IconSun,
} from "@/components/Icons";

const THEME_STORAGE_KEY = "burnbrake_theme";
type ThemeMode = "light" | "dark";

function readInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    // ignore storage access issues
  }
  return "light";
}

const NAV_ITEMS = [
  { to: "/", label: "Overview", Icon: IconOverview },
  { to: "/console", label: "Gateway Console", Icon: IconConsole },
  { to: "/audit", label: "Multi-Agent Audit", Icon: IconAudit },
  { to: "/docs", label: "Docs", Icon: IconDocs },
  { to: "/about", label: "About", Icon: IconAbout },
] as const;

export default function Layout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const [opKey, setOpKey] = useState(() => getOperatorKey());
  const [theme, setTheme] = useState<ThemeMode>(() => readInitialTheme());

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage access issues
    }
  }, [theme]);

  const onOpKeyChange = (val: string) => {
    setOpKey(val);
    setOperatorKey(val);
  };

  const toggleTheme = () => {
    setTheme((prev) => (prev === "light" ? "dark" : "light"));
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div>
          <Link to="/" className="sidebar-brand">
            <BurnBrakeLogo size={24} />
            <span>BurnBrake</span>
          </Link>

          <nav className="sidebar-nav" aria-label="Primary">
            {NAV_ITEMS.map(({ to, label, Icon }) => (
              <Link
                key={to}
                to={to}
                aria-current={pathname === to ? "page" : undefined}
                className={`sidebar-link${pathname === to ? " active" : ""}`}
              >
                <Icon size={16} />
                <span>{label}</span>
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
            <IconGitHub />
            <span>GitHub Repository</span>
          </a>
        </div>
      </aside>

      <div className="main-wrap">
        <header className="topbar">
          <div className="row">
            <span className="pill">
              <IconPower size={13} />
              <span>Control plane</span>
            </span>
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
            <button
              type="button"
              className="btn btn-sm"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
              title={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
            >
              {theme === "light" ? <IconMoon /> : <IconSun />}
              <span>{theme === "light" ? "Dark" : "Light"}</span>
            </button>
            <Link to="/docs" className="btn btn-sm">
              <IconDocs size={14} />
              <span>Docs</span>
            </Link>
            <Link to="/console" className="btn btn-sm btn-cyan">
              <IconConsole size={14} />
              <span>Open Console</span>
            </Link>
          </div>
        </header>

        <main className="main-content">{children}</main>
      </div>
    </div>
  );
}
