import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import BurnBrakeLogo from "@/components/BurnBrakeLogo";
import { IconMoon, IconSun } from "@/components/icons";
import { checkHealth } from "@/lib/api";
import { toggleWorkbenchMode, useLiveTelemetry } from "@/lib/liveStore";

const NAV_ITEMS = [
  { href: "/", label: "Monitor" },
  { href: "/agents", label: "Agents & Keys" },
  { href: "/routing", label: "Sandbox" },
  { href: "/audit", label: "Autopsy" },
] as const;

const STORAGE_KEY = "burnbrake-theme";
type Theme = "light" | "dark";
type Connection = "checking" | "online" | "waking";

export default function AppShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const [connection, setConnection] = useState<Connection>("checking");
  const [theme, setTheme] = useState<Theme>("light");
  const { workbenchEnabled, workbenchBusy, streamConnected, continuousRunning } =
    useLiveTelemetry();

  useEffect(() => {
    setTheme(document.documentElement.classList.contains("dark") ? "dark" : "light");
  }, []);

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

  return (
    <div className="min-h-screen bg-paper text-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-ink focus:px-3 focus:py-2 focus:text-[13px] focus:text-surface"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-30 border-b border-hairline bg-surface/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-6">
            <Link to="/" className="flex items-center gap-2.5 text-ink">
              <BurnBrakeLogo size={24} />
              <span className="text-[16px] font-semibold tracking-tight">
                BurnBrake
              </span>
            </Link>

            <nav aria-label="Primary" className="flex items-center gap-1">
              {NAV_ITEMS.map((item) => {
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    to={item.href}
                    aria-current={active ? "page" : undefined}
                    className={`rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors ${
                      active
                        ? "bg-ink text-surface"
                        : "text-muted hover:bg-paper hover:text-ink"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="hidden items-center gap-2 font-mono text-[11px] text-muted md:flex">
              <span
                className={`h-2 w-2 rounded-full ${
                  connection === "online"
                    ? "bg-emerald-500"
                    : connection === "waking"
                      ? "bg-amber-500"
                      : "bg-muted"
                }`}
              />
              <span>
                {connection === "online" ? "Gateway Online" : "Connecting"}
              </span>
              <span>·</span>
              <span>{streamConnected ? "SSE Live" : "Polling"}</span>
              {continuousRunning && (
                <>
                  <span>·</span>
                  <span className="text-signal">Sim Active</span>
                </>
              )}
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={workbenchEnabled}
              disabled={workbenchBusy}
              onClick={() => void toggleWorkbenchMode()}
              className={`inline-flex min-h-[34px] items-center gap-2 rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors ${
                workbenchEnabled
                  ? "border-ink bg-ink text-surface"
                  : "border-signal/60 bg-signal/10 text-signal"
              } disabled:opacity-50`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  workbenchEnabled ? "bg-emerald-400" : "bg-signal"
                }`}
              />
              {workbenchEnabled ? "Guardrails: On" : "Guardrails: Off"}
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              className="inline-flex min-h-[34px] items-center justify-center rounded-lg border border-hairline bg-paper px-2.5 text-muted transition-colors hover:text-ink"
            >
              {theme === "dark" ? <IconSun /> : <IconMoon />}
            </button>
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        {children}
      </main>
    </div>
  );
}
