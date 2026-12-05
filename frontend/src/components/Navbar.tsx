import { Link, useLocation } from "react-router-dom";
import { useCallback, useEffect, useState } from "react";
import { IconMoon, IconSun } from "@/components/icons";
import { checkHealth } from "@/lib/api";
import { toggleWorkbenchMode, useLiveTelemetry } from "@/lib/liveStore";

const LINKS = [
  { href: "/", label: "Monitor" },
  { href: "/audit", label: "Audit" },
  { href: "/report", label: "Report" },
  { href: "/tutorial", label: "Tutorial" },
  { href: "/docs", label: "Docs" },
  { href: "/about", label: "About" },
] as const;

const STORAGE_KEY = "burnbrake-theme";

type Theme = "light" | "dark";
type Connection = "checking" | "online" | "waking";

export default function Navbar() {
  const { pathname } = useLocation();
  const [connection, setConnection] = useState<Connection>("checking");
  const [theme, setTheme] = useState<Theme>("light");
  const { workbenchEnabled, workbenchBusy, streamConnected } = useLiveTelemetry();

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
        /* Storage can be unavailable; the class change still applies. */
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

  return (
    <header className="sticky top-0 z-30 border-b border-hairline bg-paper/95 backdrop-blur">
      <div className="mx-auto max-w-page">
        <nav className="flex min-h-16 w-full flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
          <div className="flex items-center gap-6">
            <Link
              to="/"
              className="flex items-center gap-2 text-[18px] font-bold leading-[24px] tracking-[-0.02em] text-ink"
            >
              <span className="inline-block h-2.5 w-2.5 rounded-sm bg-signal" aria-hidden />
              BurnBrake
            </Link>

            <ul className="flex flex-wrap items-center gap-4 sm:gap-6">
              {LINKS.map((link) => {
                const active =
                  link.href === "/" ? pathname === "/" : pathname.startsWith(link.href);
                return (
                  <li key={link.href}>
                    <Link
                      to={link.href}
                      aria-current={active ? "page" : undefined}
                      className={`text-[14px] leading-[20px] transition-colors ${
                        active ? "font-semibold text-ink" : "text-muted hover:text-ink"
                      }`}
                    >
                      {link.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              role="switch"
              aria-checked={workbenchEnabled}
              disabled={workbenchBusy}
              onClick={() => void toggleWorkbenchMode()}
              title={
                workbenchEnabled
                  ? "BurnBrake Guardrails ON: loops, caps, and auto-downgrade enforced"
                  : "BurnBrake Guardrails OFF: raw unprotected frontier bleed"
              }
              className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 font-mono text-[12px] font-medium leading-[18px] transition-colors disabled:opacity-50 ${
                workbenchEnabled
                  ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  : "border-rose-500/50 bg-rose-500/10 text-rose-600 dark:text-rose-400"
              }`}
            >
              <span
                aria-hidden
                className={`h-2 w-2 rounded-full ${
                  workbenchEnabled ? "bg-emerald-500" : "bg-rose-500 animate-pulse"
                }`}
              />
              <span>
                Guardrails: {workbenchEnabled ? "ON (Protected)" : "OFF (Unprotected)"}
              </span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              aria-pressed={theme === "dark"}
              className="flex items-center gap-1.5 rounded-lg border border-hairline px-2.5 py-1.5 text-[13px] leading-[18px] text-muted transition-colors hover:border-muted hover:text-ink"
            >
              {theme === "dark" ? <IconSun /> : <IconMoon />}
              <span className="hidden md:inline">
                {theme === "dark" ? "Light" : "Dark"}
              </span>
            </button>

            <div role="status" aria-live="polite" className="flex items-center gap-1.5 pl-1">
              <span
                aria-hidden
                className={`h-2 w-2 rounded-full ${
                  online ? (streamConnected ? "bg-emerald-500" : "bg-ink") : "animate-pulse bg-muted"
                }`}
              />
              <span className="hidden text-[13px] leading-[18px] text-muted sm:inline">
                {online ? (streamConnected ? "Live" : "Online") : "Waking..."}
              </span>
            </div>
          </div>
        </nav>
      </div>
    </header>
  );
}
