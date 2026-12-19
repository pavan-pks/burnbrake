import { Suspense, lazy } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import Layout from "@/components/Layout";
import Home from "@/pages/Home";
import Docs from "@/pages/Docs";
import About from "@/pages/About";

const Console = lazy(() => import("@/pages/Console"));
const Audit = lazy(() => import("@/pages/Audit"));

export default function App() {
  return (
    <Layout>
      <Suspense fallback={<div className="muted">Loading...</div>}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/console" element={<Console />} />
          <Route path="/audit" element={<Audit />} />
          <Route path="/docs" element={<Docs />} />
          <Route path="/about" element={<About />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </Layout>
  );
}
