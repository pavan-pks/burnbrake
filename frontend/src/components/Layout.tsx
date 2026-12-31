import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import BurnBrakeLogo from "@/components/BurnBrakeLogo";
import {
  IconAbout,
  IconAudit,
  IconConsole,
  IconDocs,
  IconGitHub,
  IconKey,
  IconMoon,
  IconOverview,
  IconPower,
  IconSun,
} from "@/components/Icons";
import { GITHUB_URL, PROXY_BASE_URL, getOperatorKey, setOperatorKey } from "@/lib/api";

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
  { to: "/", label: "Agents", Icon: IconOverview },
  { to: "/keys", label: "API Keys", Icon: IconKey },
  { to: "/audit", label: "Cost Audit", Icon: IconAudit },
  { to: "/docs", label: "Docs", Icon: IconDocs },
] as const;

export default function Layout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const [opKey, setOpKey] = useState(() => getOperatorKey());
  const [opPopoverOpen, setOpPopoverOpen] = useState(false);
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

  const isNavActive = (to: string) => {
    if (to === "/") return pathname === "/" || pathname.startsWith("/agents/");
    return pathname === to;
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
                aria-current={isNavActive(to) ? "page" : undefined}
                className={`sidebar-link${isNavActive(to) ? " active" : ""}`}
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
          <Link
            to="/about"
            aria-current={pathname === "/about" ? "page" : undefined}
            className={`sidebar-link${pathname === "/about" ? " active" : ""}`}
          >
            <IconAbout size={16} />
            <span>About</span>
          </Link>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noreferrer"
            className="btn btn-sm"
            style={{ marginTop: 2 }}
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
          <div className="row" style={{ position: "relative" }}>
            <button
              type="button"
              className={`pill ${opKey.trim() ? "pill-lime" : ""}`}
              style={{ cursor: "pointer" }}
              onClick={() => setOpPopoverOpen((v) => !v)}
              aria-expanded={opPopoverOpen}
              aria-label="Operator Key settings"
            >
              <span aria-hidden="true">{opKey.trim() ? "●" : "○"}</span>
              <span>{opKey.trim() ? "Unlocked" : "Operator Key"}</span>
            </button>
            {opPopoverOpen && (
              <div
                role="dialog"
                aria-label="Operator API Key"
                className="card"
                style={{
                  position: "absolute",
                  top: "calc(100% + 8px)",
                  right: 0,
                  zIndex: 50,
                  padding: 12,
                  width: 260,
                  display: "grid",
                  gap: 8,
                  boxShadow: "var(--shadow-card)",
                }}
              >
                <label className="mono muted" style={{ fontSize: "0.74rem" }}>
                  X-Operator-Key (stored locally)
                </label>
                <input
                  type="password"
                  aria-label="Operator API Key"
                  placeholder="Enter X-Operator-Key"
                  value={opKey}
                  onChange={(e) => onOpKeyChange(e.target.value)}
                  className="input mono"
                  style={{ minHeight: 30, padding: "4px 10px", fontSize: "0.78rem" }}
                />
                <div className="row-between">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      onOpKeyChange("");
                      setOpPopoverOpen(false);
                    }}
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-cyan"
                    onClick={() => setOpPopoverOpen(false)}
                  >
                    Done
                  </button>
                </div>
              </div>
            )}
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
            <Link to="/keys" className="btn btn-sm">
              <IconKey size={14} />
              <span>API Keys</span>
            </Link>
            <Link to="/" className="btn btn-sm btn-cyan">
              <IconConsole size={14} />
              <span>Agents</span>
            </Link>
          </div>
        </header>

        <main className="main-content">{children}</main>
      </div>
    </div>
  );
}
