import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { io } from "socket.io-client";
import { api } from "../lib/api.js";

const SEVERITY_LABEL = {
  minor: "Minor", moderate: "Moderate", major: "Major", total_loss: "Total loss",
};

export default function ClaimPage({ flow }) {
  const navigate = useNavigate();
  const [details, setDetails] = useState({ incidentDate: "", description: "" });
  const [claim, setClaim] = useState(null);
  const [assessment, setAssessment] = useState(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState(null);
  const [liveStatus, setLiveStatus] = useState(null);
  const socketRef = useRef(null);

  // Live status via Socket.io
  useEffect(() => {
    const socket = io(api.base, { transports: ["websocket", "polling"] });
    socketRef.current = socket;
    socket.on("claim:update", (payload) => {
      if (!claim || payload.claimId === claim.id) {
        if (payload.status) setLiveStatus(payload.status);
        if (payload.assessment) setAssessment(payload.assessment);
      }
    });
    return () => socket.disconnect();
  }, [claim]);

  const set = (k, v) => setDetails((d) => ({ ...d, [k]: v }));

  async function raise() {
    setBusy(true);
    setErr(null);
    try {
      const res = await api.raiseClaim(flow.policyId, details.incidentDate, details.description);
      setClaim(res.claim);
      setLiveStatus(res.claim.status);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function uploadPhoto(file) {
    if (!file || !claim) return;
    setUploading(true);
    setErr(null);
    try {
      const res = await api.uploadClaimPhoto(claim.id, file);
      if (res.assessment) setAssessment(res.assessment);
      if (res.extractionStatus === "pending") {
        setErr(null);
      }
    } catch (e) {
      setErr(e.message);
    } finally {
      setUploading(false);
    }
  }

  if (!flow.policyId) {
    return (
      <div className="fade-in">
        <div className="page-eyebrow">Step 4</div>
        <h1 className="page-title">Raise a claim</h1>
        <div className="notice">No active policy. Issue a policy in step 3 first.</div>
        <div className="btn-row">
          <button className="btn btn--ghost" onClick={() => navigate("/policy")}>← Go to policy</button>
        </div>
      </div>
    );
  }

  return (
    <div className="fade-in">
      <div className="page-eyebrow">Step 4</div>
      <h1 className="page-title">Raise a claim</h1>
      <p className="page-desc">
        Report an incident against the active policy and upload damage photos. The
        system assesses severity and flags anything that needs a closer look.
      </p>

      {!claim ? (
        <div className="card">
          <h3 className="card__title">Incident details</h3>
          <div className="grid">
            <div className="field">
              <label>Date of incident</label>
              <input type="date" value={details.incidentDate} onChange={(e) => set("incidentDate", e.target.value)} />
            </div>
          </div>
          <div className="field" style={{ marginTop: 16 }}>
            <label>What happened?</label>
            <input value={details.description} onChange={(e) => set("description", e.target.value)} placeholder="Brief description of the incident" />
          </div>
          {err && <p className="error-text">{err}</p>}
          <div className="btn-row">
            <button className="btn btn--primary" onClick={raise} disabled={busy}>
              {busy ? <span className="spinner" /> : "Raise claim"}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="card">
            <span className={`badge badge--${liveStatus === "settled" || liveStatus === "approved" ? "done" : "pending"}`}>
              {(liveStatus || claim.status).replace(/_/g, " ")}
            </span>
            <div style={{ marginTop: 14 }}>
              <div style={{ fontSize: 13, color: "var(--muted)" }}>Claim number</div>
              <div style={{ fontFamily: "var(--display)", fontSize: 22, fontWeight: 700 }}>{claim.claim_number}</div>
            </div>
          </div>

          <div className="card">
            <h3 className="card__title">Upload damage photo</h3>
            <label className="drop">
              <input type="file" accept="image/*" onChange={(e) => uploadPhoto(e.target.files[0])} />
              <div className="drop__icon">{uploading ? <span className="spinner" style={{ borderTopColor: "var(--amber)", borderColor: "rgba(232,163,61,.3)" }} /> : "\u2191"}</div>
              <div className="drop__label">{uploading ? "Assessing damage…" : "Click to upload accident photo"}</div>
              <div className="drop__hint">Estimates severity and flags suspicious patterns</div>
            </label>
            {err && <p className="error-text">{err}</p>}

            {assessment && !assessment._parseError && (
              <div style={{ marginTop: 18 }}>
                {assessment.severity && (
                  <span className={`badge badge--${assessment.severity}`}>
                    {SEVERITY_LABEL[assessment.severity] || assessment.severity}
                  </span>
                )}
                <dl className="kv" style={{ marginTop: 12 }}>
                  {assessment.affected_parts && (
                    <>
                      <dt>Affected parts</dt>
                      <dd>{assessment.affected_parts.join(", ") || "—"}</dd>
                    </>
                  )}
                  {assessment.repair_likely && (
                    <>
                      <dt>Likely repair</dt>
                      <dd>{assessment.repair_likely.replace(/_/g, " ")}</dd>
                    </>
                  )}
                  {assessment.notes && (
                    <>
                      <dt>Notes</dt>
                      <dd>{assessment.notes}</dd>
                    </>
                  )}
                </dl>
                {assessment.fraud_flags && assessment.fraud_flags.length > 0 && (
                  <div className="notice" style={{ background: "#fbeae8", color: "var(--red)", borderColor: "#f3c9c3" }}>
                    <strong>Flags for review:</strong> {assessment.fraud_flags.join("; ")}
                  </div>
                )}
              </div>
            )}
            {assessment && assessment._parseError && (
              <div className="notice" style={{ marginTop: 16 }}>Photo stored. Assessment pending AWS credentials.</div>
            )}
          </div>

          <div className="btn-row">
            <button className="btn btn--ghost" onClick={() => navigate("/policy")}>← Back to policy</button>
          </div>
        </>
      )}
    </div>
  );
}
