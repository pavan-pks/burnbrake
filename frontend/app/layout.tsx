import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import Navbar from "@/components/Navbar";
import "./globals.css";

export const metadata: Metadata = {
  title: "BurnBrake",
  description: "The AI spend circuit breaker.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="min-h-screen bg-paper font-sans text-ink antialiased">
        <Navbar />
        <main className="mx-auto w-full max-w-[1760px] px-6 pb-24">
          <p className="mt-12 text-[14px] leading-[20px] text-muted">
            Simulated environment — live proxy telemetry
          </p>
          <div className="mt-12">{children}</div>
        </main>
      </body>
    </html>
  );
}
