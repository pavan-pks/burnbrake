import { Suspense, lazy, useEffect } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import Navbar from "@/components/Navbar";

// Each route is split so the Monitor dashboard does not pay for React Flow or
// the markdown renderer, and vice versa. React Flow in particular is heavy and
// only ever needed on /audit.
const Monitor = lazy(() => import("@/pages/Monitor"));
const Audit = lazy(() => import("@/pages/Audit"));
const Report = lazy(() => import("@/pages/Report"));

const TITLES: Record<string, string> = {
  "/": "Monitor · BurnBrake",
  "/audit": "Audit · BurnBrake",
  "/report": "Report · BurnBrake",
};

/** Keeps the document title in step with client-side navigation. */
function useDocumentTitle() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = TITLES[pathname] ?? "BurnBrake";
  }, [pathname]);
}

/** Route-level fallback. Mirrors the page rhythm so the swap is not a jump. */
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
      <main className="mx-auto w-full max-w-page px-6 pb-24">
        {/*
          Precise about what is simulated. Calls really go out to Gemini
          through the proxy; only the dollar figures are computed from a price
          table (see `_compute_simulated_cost`), so "simulated" alone would
          wrongly imply the traffic is fake.
        */}
        <p className="mt-12 text-[14px] leading-[20px] text-muted">
          Live proxy routing — costs computed from a fixed price table
        </p>
        <div className="mt-12">
          <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route path="/" element={<Monitor />} />
              <Route path="/audit" element={<Audit />} />
              <Route path="/report" element={<Report />} />
            </Routes>
          </Suspense>
        </div>
      </main>
    </>
  );
}
