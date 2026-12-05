import { Suspense, lazy, useEffect } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import AppShell from "@/components/AppShell";

const Monitor = lazy(() => import("@/pages/Monitor"));
const Agents = lazy(() => import("@/pages/Agents"));
const Routing = lazy(() => import("@/pages/Routing"));
const Audit = lazy(() => import("@/pages/Audit"));
const Report = lazy(() => import("@/pages/Report"));
const Docs = lazy(() => import("@/pages/Docs"));
const Tutorial = lazy(() => import("@/pages/Tutorial"));
const About = lazy(() => import("@/pages/About"));

const TITLES: Record<string, string> = {
  "/": "Live monitor · BurnBrake",
  "/agents": "Agents and budgets · BurnBrake",
  "/routing": "Routing pipeline · BurnBrake",
  "/audit": "Cost audit · BurnBrake",
  "/report": "Autopsy report · BurnBrake",
  "/tutorial": "Tutorial · BurnBrake",
  "/docs": "SDK and API docs · BurnBrake",
  "/about": "Models and thesis · BurnBrake",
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
          <Route path="/report" element={<Report />} />
          <Route path="/tutorial" element={<Tutorial />} />
          <Route path="/docs" element={<Docs />} />
          <Route path="/about" element={<About />} />
        </Routes>
      </Suspense>
    </AppShell>
  );
}
