import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api.js";

const inr = (n) => "\u20b9" + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });

export default function PolicyPage({ flow, update }) {
  const navigate = useNavigate();
  const [customer, setCustomer] = useState({ full_name: "", email: "", phone: "" });
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState(flow.policyId ? flow : null);
  const [err, setErr] = useState(null);

  const set = (k, v) => setCustomer((c) => ({ ...c, [k]: v }));

  async function issue() {
    setBusy(true);
    setErr(null);
    try {
      const res = await api.issuePolicy(flow.quoteId, customer);
      update({
        policyId: res.policyId,
        policyNumber: res.policyNumber,
        pdfPath: res.pdfDownloadPath,
      });
      setIssued(res);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (issued) {
    const pdfUrl = `${api.base}${issued.pdfDownloadPath || flow.pdfPath}`;
    const num = issued.policyNumber || flow.policyNumber;
    return (
      <div className="fade-in">
        <div className="page-eyebrow">Step 3 — issued</div>
        <h1 className="page-title">Policy active</h1>
        <p className="page-desc">The policy has been issued and the document is ready to download.</p>

        <div className="card">
          <span className="badge badge--done">✓ Active</span>
          <div style={{ marginTop: 16 }}>
            <div style={{ fontSize: 13, color: "var(--muted)" }}>Policy number</div>
            <div style={{ fontFamily: "var(--display)", fontSize: 26, fontWeight: 700, letterSpacing: "-.01em" }}>{num}</div>
          </div>
          <div className="btn-row">
            <a className="btn btn--primary" href={pdfUrl} target="_blank" rel="noreferrer">
              Download policy PDF
            </a>
            <button className="btn btn--ghost" onClick={() => navigate("/claim")}>
              Raise a claim →
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fade-in">
      <div className="page-eyebrow">Step 3</div>
      <h1 className="page-title">Issue the policy</h1>
      <p className="page-desc">
        Confirm the policyholder's details. On issue, a policy number is generated and
        the policy document is produced as a PDF.
      </p>

      {!flow.quoteId && (
        <div className="notice">No quote selected. Start from step 1 to create one.</div>
      )}

      {flow.quote && (
        <div className="card">
          <h3 className="card__title">Premium summary</h3>
          <dl className="kv">
            <dt>Coverage</dt>
            <dd>{flow.quote.coverageType === "comprehensive" ? "Comprehensive" : "Third party"}</dd>
            <dt>IDV</dt>
            <dd>{inr(flow.quote.idv)}</dd>
            <dt>Total premium</dt>
            <dd>{inr(flow.quote.totalPremium)} (incl. GST)</dd>
          </dl>
        </div>
      )}

      <div className="card">
        <h3 className="card__title">Policyholder</h3>
        <div className="grid">
          <div className="field">
            <label>Full name</label>
            <input value={customer.full_name} onChange={(e) => set("full_name", e.target.value)} placeholder="As per RC / licence" />
          </div>
          <div className="field">
            <label>Email</label>
            <input type="email" value={customer.email} onChange={(e) => set("email", e.target.value)} />
          </div>
          <div className="field">
            <label>Phone</label>
            <input value={customer.phone} onChange={(e) => set("phone", e.target.value)} />
          </div>
        </div>
      </div>

      {err && <p className="error-text">{err}</p>}

      <div className="btn-row">
        <button className="btn btn--ghost" onClick={() => navigate("/documents")}>← Back</button>
        <button className="btn btn--primary" onClick={issue} disabled={busy || !flow.quoteId}>
          {busy ? <span className="spinner" /> : "Pay & issue policy"}
        </button>
      </div>
    </div>
  );
}
