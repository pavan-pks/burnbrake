"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { checkHealth } from "@/lib/api";

const LINKS = [
  { href: "/", label: "Monitor" },
  { href: "/audit", label: "Audit" },
  { href: "/report", label: "Report" },
] as const;

type Connection = "checking" | "online" | "waking";

export default function Navbar() {
  const pathname = usePathname();
  const [connection, setConnection] = useState<Connection>("checking");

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
      <div className="mx-auto max-w-[1760px]">
        <nav className="flex h-16 w-full items-center justify-between gap-4 px-6">
          <Link
            href="/"
            className="text-[18px] font-bold leading-[24px] tracking-[-0.02em] text-ink"
          >
            BurnBrake
          </Link>

          <div className="flex items-center gap-4 sm:gap-8">
            <ul className="flex items-center gap-4 sm:gap-8">
              {LINKS.map((link) => {
                const active =
                  link.href === "/"
                    ? pathname === "/"
                    : pathname.startsWith(link.href);
                return (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      aria-current={active ? "page" : undefined}
                      className={`text-[14px] leading-[20px] transition-colors ${
                        active
                          ? "font-medium text-ink"
                          : "text-muted hover:text-ink"
                      }`}
                    >
                      {link.label}
                    </Link>
                  </li>
                );
              })}
            </ul>

            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-2"
            >
              <span
                aria-hidden
                className={`h-2 w-2 rounded-full ${
                  online ? "bg-ink" : "animate-pulse bg-muted"
                }`}
              />
              <span className="text-[14px] leading-[20px] text-muted">
                {online ? "Online" : "Waking..."}
              </span>
            </div>
          </div>
        </nav>
      </div>
    </header>
  );
}
