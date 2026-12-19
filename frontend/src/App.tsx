import { Suspense, lazy, useEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import AppShell from "@/components/AppShell";

const Monitor = lazy(() => import("@/pages/Monitor"));
const Agents = lazy(() => import("@/pages/Agents"));
const Routing = lazy(() => import("@/pages/Routing"));
const Audit = lazy(() => import("@/pages/Audit"));

const TITLES: Record<string, string> = {
  "/": "Live monitor · BurnBrake",
  "/agents": "Agents & keys · BurnBrake",
  "/routing": "Proxy sandbox · BurnBrake",
  "/audit": "Cost autopsy · BurnBrake",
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
    <AppShell>
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<Monitor />} />
          <Route path="/agents" element={<Agents />} />
          <Route path="/routing" element={<Routing />} />
          <Route path="/audit" element={<Audit />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </AppShell>
  );
}
