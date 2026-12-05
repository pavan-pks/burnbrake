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
      <Navbar />
      <main className="mx-auto w-full max-w-page px-4 pb-24 pt-8 sm:px-6">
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
