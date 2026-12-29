import { Suspense, lazy } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import Layout from "@/components/Layout";
import AgentsPage from "@/pages/AgentsPage";
import Docs from "@/pages/Docs";
import About from "@/pages/About";

const AgentDetailPage = lazy(() => import("@/pages/AgentDetailPage"));
const KeysPage = lazy(() => import("@/pages/KeysPage"));
const Audit = lazy(() => import("@/pages/Audit"));

export default function App() {
  return (
    <Layout>
      <Suspense fallback={<div className="muted">Loading...</div>}>
        <Routes>
          <Route path="/" element={<AgentsPage />} />
          <Route path="/agents/:id" element={<AgentDetailPage />} />
          <Route path="/keys" element={<KeysPage />} />
          <Route path="/audit" element={<Audit />} />
          <Route path="/docs" element={<Docs />} />
          <Route path="/about" element={<About />} />
          <Route path="/console" element={<Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </Layout>
  );
}
