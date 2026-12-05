import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import BurnBrakeLogo from "@/components/BurnBrakeLogo";
import { IconMoon, IconSun } from "@/components/icons";
import { checkHealth } from "@/lib/api";
import { toggleWorkbenchMode, useLiveTelemetry } from "@/lib/liveStore";

const NAV_GROUPS = [
  {
    title: "Command center",
    items: [
      { href: "/", label: "Live monitor" },
      { href: "/agents", label: "Agents and budgets" },
      { href: "/routing", label: "Routing pipeline" },
    ],
  },
  {
    title: "Diagnostics",
    items: [
      { href: "/audit", label: "Cost audit" },
      { href: "/report", label: "Autopsy report" },
    ],
  },
  {
    title: "Reference",
    items: [
      { href: "/tutorial", label: "Tutorial" },
      { href: "/docs", label: "SDK and API docs" },
      { href: "/about", label: "Models and thesis" },
    ],
  },
] as const;

const STORAGE_KEY = "burnbrake-theme";
type Theme = "light" | "dark";
type Connection = "checking" | "online" | "waking";

export default function AppShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const [connection, setConnection] = useState<Connection>("checking");
  const [theme, setTheme] = useState<Theme>("light");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const { workbenchEnabled, workbenchBusy, streamConnected, continuousRunning } =
    useLiveTelemetry();

  useEffect(() => {
    setTheme(document.documentElement.classList.contains("dark") ? "dark" : "light");
  }, []);

  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  const toggleTheme = useCallback(() => {
    setTheme((current) => {
      const next: Theme = current === "dark" ? "light" : "dark";
      document.documentElement.classList.toggle("dark", next === "dark");
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        /* Storage unavailable. */
      }
      return next;
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const probe = async () => {
      let nextDelay = 20_000;
      try {
        const health = await checkHealth();
        if (cancelled) return;
        if (health.status === "online") {
          setConnection("online");
        } else {
          setConnection("waking");
          nextDelay = 5_000;
        }
      } catch {
        if (cancelled) return;
        setConnection("waking");
        nextDelay = 5_000;
      }
      if (!cancelled) timer = setTimeout(probe, nextDelay);
    };

    void probe();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  const online = connection === "online";

  const sidebarContent = (
    <nav aria-label="Primary" className="flex h-full flex-col justify-between p-4">
      <div className="space-y-6">
        <div className="px-2 pt-1">
          <Link
            to="/"
            className="inline-flex items-center gap-2.5 text-[18px] font-semibold leading-[24px] tracking-[-0.02em] text-ink"
          >
            <BurnBrakeLogo size={22} />
            <span>BurnBrake</span>
          </Link>
          <p className="mt-1.5 text-[12px] text-muted">
            AI spend circuit breaker
          </p>
        </div>

        <div className="space-y-6">
          {NAV_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1">
              <p className="px-2 pb-1 text-[12px] font-medium text-muted">
                {group.title}
              </p>
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const active =
                    item.href === "/"
                      ? pathname === "/"
                      : pathname.startsWith(item.href);
                  return (
                    <li key={item.href}>
                      <Link
                        to={item.href}
                        aria-current={active ? "page" : undefined}
                        className={`flex h-9 items-center rounded-lg px-3 text-[14px] leading-[20px] transition-colors ${
                          active
                            ? "bg-surface font-medium text-ink shadow-sm ring-1 ring-hairline"
                            : "text-muted hover:bg-surface/60 hover:text-ink"
                        }`}
                      >
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-2 rounded-card border border-hairline bg-surface p-3 font-mono text-[12px]">
        <div className="flex items-center justify-between">
          <span className="text-muted">Proxy</span>
          <span className="text-ink">{online ? "Online" : "Connecting"}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted">Stream</span>
          <span className="text-ink">{streamConnected ? "Live SSE" : "Polling"}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted">Simulator</span>
          <span className={continuousRunning ? "text-signal" : "text-muted"}>
            {continuousRunning ? "Streaming" : "Idle"}
          </span>
        </div>
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen bg-paper text-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-ink focus:px-4 focus:py-2 focus:text-[14px] focus:font-medium focus:text-surface"
      >
        Skip to main content
      </a>

      <div className="mx-auto flex max-w-page">
        {/* Desktop persistent sidebar */}
        <aside className="sticky top-0 hidden h-screen w-60 shrink-0 border-r border-hairline bg-paper lg:block">
          {sidebarContent}
        </aside>

        {/* Mobile slide-over sidebar */}
        {mobileNavOpen && (
          <div className="fixed inset-0 z-40 flex lg:hidden">
            <div
              className="fixed inset-0 bg-ink/30"
              onClick={() => setMobileNavOpen(false)}
              aria-hidden
            />
            <aside className="relative z-50 h-full w-64 border-r border-hairline bg-paper">
              {sidebarContent}
            </aside>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          {/* Functional-layer Liquid Glass bar */}
          <header className="bb-glass-bar sticky top-0 z-30 border-b border-hairline">
            <div className="flex h-16 items-center justify-between gap-4 px-4 sm:px-8">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setMobileNavOpen((v) => !v)}
                  aria-label="Toggle navigation menu"
                  aria-expanded={mobileNavOpen}
                  className="min-h-[36px] rounded-lg border border-hairline bg-surface px-3 py-1.5 text-[14px] font-medium text-ink lg:hidden"
                >
                  Menu
                </button>
                <span className="font-mono text-[13px] text-muted">
                  /proxy/v1/chat/completions
                </span>
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  role="switch"
                  aria-checked={workbenchEnabled}
                  disabled={workbenchBusy}
                  onClick={() => void toggleWorkbenchMode()}
                  className={`min-h-[36px] rounded-lg border px-3 py-1.5 font-mono text-[12px] font-medium transition-colors disabled:opacity-50 ${
                    workbenchEnabled
                      ? "border-hairline bg-surface text-ink hover:border-muted"
                      : "border-signal/60 bg-surface text-signal hover:border-signal"
                  }`}
                >
                  Guardrails: {workbenchEnabled ? "On" : "Off"}
                </button>

                <button
                  type="button"
                  onClick={toggleTheme}
                  aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
                  aria-pressed={theme === "dark"}
                  className="flex min-h-[36px] items-center gap-2 rounded-lg border border-hairline bg-surface px-3 py-1.5 text-[13px] text-muted transition-colors hover:border-muted hover:text-ink"
                >
                  {theme === "dark" ? <IconSun /> : <IconMoon />}
                  <span className="hidden sm:inline">
                    {theme === "dark" ? "Light" : "Dark"}
                  </span>
                </button>
              </div>
            </div>
          </header>

          <main
            id="main-content"
            tabIndex={-1}
            className="flex-1 px-4 pb-24 pt-8 focus:outline-none sm:px-8"
          >
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
