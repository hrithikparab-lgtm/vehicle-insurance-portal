import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api.js";

const DOC_TYPES = [
  { key: "rc", label: "Registration Certificate (RC)", hint: "Auto-fills make, model, engine, chassis" },
  { key: "dl", label: "Driving Licence", hint: "Reads name and licence number" },
  { key: "prev_policy", label: "Previous policy", hint: "Reads NCB, IDV, expiry" },
];

function ExtractionResult({ result }) {
  if (!result) return null;
  const { extractionStatus, extracted } = result;

  if (extractionStatus === "pending") {
    return (
      <div className="notice">
        Uploaded and stored. AI extraction is pending — add the AWS credentials in
        Render to enable automatic field reading.
      </div>
    );
  }
  if (extractionStatus === "failed") {
    return <p className="error-text">Extraction failed. The document was stored; you can retry.</p>;
  }
  if (extracted && extracted._parseError) {
    return <div className="notice">The model responded, but the result needs review.</div>;
  }
  if (extracted) {
    const entries = Object.entries(extracted).filter(([k]) => !k.startsWith("_"));
    return (
      <div style={{ marginTop: 16 }}>
        <span className="badge badge--done">✓ Extracted</span>
        <dl className="kv" style={{ marginTop: 12 }}>
          {entries.map(([k, v]) => (
            <div key={k} style={{ display: "contents" }}>
              <dt>{k.replace(/_/g, " ")}</dt>
              <dd>{v == null ? "—" : Array.isArray(v) ? v.join(", ") : String(v)}</dd>
            </div>
          ))}
        </dl>
      </div>
    );
  }
  return null;
}

function Dropzone({ docType, label, hint, vehicleId, onResult }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [err, setErr] = useState(null);

  async function handleFile(file) {
    if (!file) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await api.uploadDocument(docType, file, vehicleId);
      setResult(res);
      onResult?.(docType, res);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <h3 className="card__title">{label}</h3>
      <label className="drop">
        <input
          type="file"
          accept="image/*,application/pdf"
          onChange={(e) => handleFile(e.target.files[0])}
        />
        <div className="drop__icon">{busy ? <span className="spinner" style={{ borderTopColor: "var(--amber)", borderColor: "rgba(232,163,61,.3)" }} /> : "\u2191"}</div>
        <div className="drop__label">{busy ? "Reading document…" : "Click to upload"}</div>
        <div className="drop__hint">{hint}</div>
      </label>
      {err && <p className="error-text">{err}</p>}
      <ExtractionResult result={result} />
    </div>
  );
}

export default function DocumentsPage({ flow, update }) {
  const navigate = useNavigate();
  const [extracted, setExtracted] = useState({});

  function onResult(docType, res) {
    setExtracted((e) => ({ ...e, [docType]: res }));
    // If RC extraction returned vehicle fields, fold them into flow.vehicle
    if (docType === "rc" && res.extracted && !res.extracted._parseError) {
      const x = res.extracted;
      update({
        vehicle: {
          ...flow.vehicle,
          make: x.make ?? flow.vehicle.make,
          model: x.model ?? flow.vehicle.model,
          engineCC: x.engine_cc ?? flow.vehicle.engineCC,
          chassis_number: x.chassis_number ?? flow.vehicle.chassis_number,
          engine_number: x.engine_number ?? flow.vehicle.engine_number,
          registration_number: x.registration_number ?? flow.vehicle.registration_number,
          registrationDate: x.registration_date ?? flow.vehicle.registrationDate,
        },
      });
    }
  }

  return (
    <div className="fade-in">
      <div className="page-eyebrow">Step 2</div>
      <h1 className="page-title">Upload documents</h1>
      <p className="page-desc">
        Upload the vehicle and owner documents. The system reads each one and pulls
        out the key fields automatically, so nothing has to be typed twice.
      </p>

      {!flow.quoteId && (
        <div className="notice">
          No quote in progress. You can still upload documents to preview extraction,
          but start from step 1 to link them to a quote.
        </div>
      )}

      {DOC_TYPES.map((d) => (
        <Dropzone
          key={d.key}
          docType={d.key}
          label={d.label}
          hint={d.hint}
          vehicleId={flow.vehicleId}
          onResult={onResult}
        />
      ))}

      <div className="btn-row">
        <button className="btn btn--ghost" onClick={() => navigate("/")}>← Back</button>
        <button className="btn btn--primary" onClick={() => navigate("/policy")} disabled={!flow.quoteId}>
          Continue to policy →
        </button>
      </div>
    </div>
  );
}
