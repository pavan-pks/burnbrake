import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import Navbar from "@/components/Navbar";
import "./globals.css";

export const metadata: Metadata = {
  title: "BurnBrake",
  description: "The AI spend circuit breaker.",
};

/**
 * Runs before first paint, synchronously in <head>.
 *
 * Without this the document paints in the light palette and then snaps to dark
 * once React hydrates — a white flash that is very visible on a dark screen.
 * The script is deliberately tiny, sets the class on <html> (which the blocking
 * parser has already created), and swallows failures so private-mode browsers
 * that throw on localStorage cannot break the page.
 */
const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem("burnbrake-theme");var d=t==="dark"||(t!== "light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d);}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-paper font-sans text-ink antialiased">
        <Navbar />
        <main className="mx-auto w-full max-w-page px-6 pb-24">
          <p className="mt-12 text-[14px] leading-[20px] text-muted">
            Simulated environment — live proxy telemetry
          </p>
          <div className="mt-12">{children}</div>
        </main>
      </body>
    </html>
  );
}
