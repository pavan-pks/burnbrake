"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { IconMoon, IconSun } from "@/components/icons";
import { checkHealth } from "@/lib/api";

const LINKS = [
  { href: "/", label: "Monitor" },
  { href: "/audit", label: "Audit" },
  { href: "/report", label: "Report" },
] as const;

const STORAGE_KEY = "burnbrake-theme";

type Theme = "light" | "dark";
type Connection = "checking" | "online" | "waking";

export default function Navbar() {
  const pathname = usePathname();
  const [connection, setConnection] = useState<Connection>("checking");
  const [theme, setTheme] = useState<Theme>("light");

  // The blocking head script has already decided the theme; read it back so the
  // toggle reflects reality without re-deriving it and causing a mismatch.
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
    <header className="border-b border-hairline">
      <div className="mx-auto max-w-page">
        <nav className="flex h-16 w-full items-center justify-between gap-4 px-4 sm:px-6">
          <Link
            href="/"
            className="text-[18px] font-bold leading-[24px] tracking-[-0.02em] text-ink"
          >
            BurnBrake
          </Link>

          <div className="flex items-center gap-3 sm:gap-8">
            <ul className="flex items-center gap-3 sm:gap-8">
              {LINKS.map((link) => {
                const active =
                  link.href === "/" ? pathname === "/" : pathname.startsWith(link.href);
                return (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      aria-current={active ? "page" : undefined}
                      className={`text-[14px] leading-[20px] transition-colors ${
                        active ? "font-medium text-ink" : "text-muted hover:text-ink"
                      }`}
                    >
                      {link.label}
                    </Link>
                  </li>
                );
              })}
            </ul>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              aria-pressed={theme === "dark"}
              className="flex items-center gap-2 rounded-lg border border-hairline px-3 py-2 text-[14px] leading-[20px] text-muted transition-colors hover:border-muted hover:text-ink"
            >
              {theme === "dark" ? <IconSun /> : <IconMoon />}
              <span className="hidden sm:inline">
                {theme === "dark" ? "Light" : "Dark"}
              </span>
            </button>

            <div role="status" aria-live="polite" className="flex items-center gap-2">
              <span
                aria-hidden
                className={`h-2 w-2 rounded-full ${
                  online ? "bg-ink" : "animate-pulse bg-muted"
                }`}
              />
              <span className="sr-only sm:hidden">
                {online ? "Online" : "Waking..."}
              </span>
              <span className="hidden text-[14px] leading-[20px] text-muted sm:inline">
                {online ? "Online" : "Waking..."}
              </span>
            </div>
          </div>
        </nav>
      </div>
    </header>
  );
}
