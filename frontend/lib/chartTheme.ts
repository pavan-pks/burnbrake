"use client";

import { useEffect, useState } from "react";

/**
 * Charts cannot use Tailwind classes for SVG props like `stroke`/`fill`, and
 * CSS custom properties do not resolve inside Recharts style objects. So we
 * read the computed variables off the document and hand Recharts real colours.
 *
 * Keeping this in one hook means the dark palette lives in `globals.css`
 * (`--ink`, `--muted`, ...) and every chart follows it for free.
 */

export type ChartTheme = {
  ink: string;
  muted: string;
  hairline: string;
  paper: string;
  surface: string;
  signal: string;
  /** Fill for area gradients, already alpha-composited. */
  inkFill: string;
  signalFill: string;
  axis: { fontSize: number; fontFamily: string; fill: string };
  tooltip: {
    contentStyle: React.CSSProperties;
    labelStyle: React.CSSProperties;
    itemStyle: React.CSSProperties;
  };
};

const FALLBACK: ChartTheme = {
  ink: "#181818",
  muted: "#6A6A6A",
  hairline: "#E5E5E5",
  paper: "#FAFAFA",
  surface: "#FFFFFF",
  signal: "#D9381E",
  inkFill: "rgba(24,24,24,0.12)",
  signalFill: "rgba(217,56,30,0.16)",
  axis: { fontSize: 14, fill: "#6A6A6A", fontFamily: "var(--font-geist-mono)" },
  tooltip: {
    contentStyle: {},
    labelStyle: {},
    itemStyle: {},
  },
};

function hexToRgba(hex: string, alpha: number): string {
  const value = hex.trim();
  const match = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(value);
  if (!match) return value;
  const [, r, g, b] = match;
  return `rgba(${parseInt(r, 16)}, ${parseInt(g, 16)}, ${parseInt(b, 16)}, ${alpha})`;
}

function read(): ChartTheme {
  if (typeof window === "undefined") return FALLBACK;
  const styles = getComputedStyle(document.documentElement);
  const pick = (name: string, fallback: string) =>
    styles.getPropertyValue(name).trim() || fallback;

  const ink = pick("--ink", FALLBACK.ink);
  const muted = pick("--muted", FALLBACK.muted);
  const hairline = pick("--hairline", FALLBACK.hairline);
  const paper = pick("--paper", FALLBACK.paper);
  const surface = pick("--surface", FALLBACK.surface);
  const signal = pick("--signal", FALLBACK.signal);

  return {
    ink,
    muted,
    hairline,
    paper,
    surface,
    signal,
    inkFill: hexToRgba(ink, 0.12),
    signalFill: hexToRgba(signal, 0.16),
    axis: { fontSize: 14, fill: muted, fontFamily: "var(--font-geist-mono)" },
    tooltip: {
      contentStyle: {
        borderRadius: 8,
        border: `1px solid ${hairline}`,
        background: surface,
        boxShadow: "none",
        padding: "8px 12px",
        fontSize: 14,
      },
      labelStyle: { color: ink, fontWeight: 600 },
      itemStyle: { color: muted },
    },
  };
}

export function useChartTheme(): ChartTheme {
  const [theme, setTheme] = useState<ChartTheme>(FALLBACK);

  useEffect(() => {
    const sync = () => setTheme(read());
    sync();

    // The toggle flips a class on <html>; observe that rather than threading
    // theme state through every page.
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);

  return theme;
}
