import { useState } from "react";
import { Routes, Route, useNavigate, useLocation } from "react-router-dom";
import QuotePage from "./pages/QuotePage.jsx";
import DocumentsPage from "./pages/DocumentsPage.jsx";
import PolicyPage from "./pages/PolicyPage.jsx";
import ClaimPage from "./pages/ClaimPage.jsx";

const STEPS = [
  { path: "/", label: "Get a quote", hint: "Vehicle details \u2192 premium" },
  { path: "/documents", label: "Upload documents", hint: "RC, licence \u2192 auto-fill" },
  { path: "/policy", label: "Issue policy", hint: "Pay \u2192 policy document" },
  { path: "/claim", label: "Raise a claim", hint: "Photos \u2192 assessment" },
];

function Rail() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const currentIdx = STEPS.findIndex((s) => s.path === pathname);

  return (
    <aside className="rail">
      <div className="rail__brand">Motor<span>·</span>Cover</div>
      <div className="rail__sub">Insurance portal — demo, release 2</div>
      <ol className="steps">
        {STEPS.map((s, i) => {
          const state = i === currentIdx ? "active" : i < currentIdx ? "done" : "";
          return (
            <li
              key={s.path}
              className={`step ${state}`}
              onClick={() => navigate(s.path)}
            >
              <div className="step__num">{i < currentIdx ? "\u2713" : i + 1}</div>
              <div>
                <div className="step__label">{s.label}</div>
                <div className="step__hint">{s.hint}</div>
              </div>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}

export default function App() {
  // Shared flow state lifted to the shell so steps can hand off data.
  const [flow, setFlow] = useState({
    quote: null,       // last calculated quote result
    quoteId: null,     // persisted quote id
    vehicleId: null,
    vehicle: {},       // vehicle form values (also fed by RC extraction)
    policyId: null,
    policyNumber: null,
    pdfPath: null,
  });
  const update = (patch) => setFlow((f) => ({ ...f, ...patch }));

  return (
    <div className="shell">
      <Rail />
      <main className="main">
        <Routes>
          <Route path="/" element={<QuotePage flow={flow} update={update} />} />
          <Route path="/documents" element={<DocumentsPage flow={flow} update={update} />} />
          <Route path="/policy" element={<PolicyPage flow={flow} update={update} />} />
          <Route path="/claim" element={<ClaimPage flow={flow} update={update} />} />
        </Routes>
      </main>
    </div>
  );
}
