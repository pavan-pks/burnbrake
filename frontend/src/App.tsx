import { Suspense, lazy, useEffect } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import Navbar from "@/components/Navbar";

const Monitor = lazy(() => import("@/pages/Monitor"));
const Audit = lazy(() => import("@/pages/Audit"));
const Report = lazy(() => import("@/pages/Report"));
const Docs = lazy(() => import("@/pages/Docs"));
const Tutorial = lazy(() => import("@/pages/Tutorial"));
const About = lazy(() => import("@/pages/About"));

const TITLES: Record<string, string> = {
  "/": "Monitor · BurnBrake",
  "/audit": "Audit · BurnBrake",
  "/report": "Report · BurnBrake",
  "/tutorial": "Tutorial · BurnBrake",
  "/docs": "Docs · BurnBrake",
  "/about": "About & Models · BurnBrake",
};

function useDocumentTitle() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = TITLES[pathname] ?? "BurnBrake";
  }, [pathname]);
}

function RouteFallback() {
  return (
    <div className="h-64" role="status" aria-live="polite">
      <span className="sr-only">Loading</span>
    </div>
  );
}

export default function App() {
  useDocumentTitle();

  return (
    <>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-ink focus:px-4 focus:py-2 focus:text-[14px] focus:font-medium focus:text-surface"
      >
        Skip to main content
      </a>
      <Navbar />
      <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-page px-4 pb-24 pt-8 focus:outline-none sm:px-6">
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/" element={<Monitor />} />
            <Route path="/audit" element={<Audit />} />
            <Route path="/report" element={<Report />} />
            <Route path="/tutorial" element={<Tutorial />} />
            <Route path="/docs" element={<Docs />} />
            <Route path="/about" element={<About />} />
          </Routes>
        </Suspense>
      </main>
    </>
  );
}
