import { useState, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api.js";

const ADDON_OPTIONS = [
  { key: "zero_depreciation", label: "Zero Depreciation" },
  { key: "engine_protection", label: "Engine Protection" },
  { key: "roadside_assistance", label: "Roadside Assistance" },
  { key: "return_to_invoice", label: "Return to Invoice" },
  { key: "ncb_protect", label: "NCB Protect" },
];

const inr = (n) =>
  "\u20b9" + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });

export default function QuotePage({ flow, update }) {
  const navigate = useNavigate();
  const [form, setForm] = useState({
    vehicleClass: "private_car",
    coverageType: "comprehensive",
    engineCC: 1197,
    grossVehicleWeight: 0,
    exShowroomPrice: 800000,
    registrationDate: "2023-06-01",
    claimFreeYears: 2,
    voluntaryDeductible: 0,
    addons: ["zero_depreciation"],
    ...flow.vehicle, // RC extraction may have pre-filled some of these
  });
  const [quote, setQuote] = useState(flow.quote);
  const [err, setErr] = useState(null);
  const [saving, setSaving] = useState(false);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const toggleAddon = (key) =>
    setForm((f) => ({
      ...f,
      addons: f.addons.includes(key)
        ? f.addons.filter((a) => a !== key)
        : [...f.addons, key],
    }));

  // Live recalculation (debounced) whenever the form changes.
  const recalc = useCallback(async () => {
    try {
      setErr(null);
      const payload = {
        ...form,
        engineCC: Number(form.engineCC),
        grossVehicleWeight: Number(form.grossVehicleWeight),
        exShowroomPrice: Number(form.exShowroomPrice),
        claimFreeYears: Number(form.claimFreeYears),
        voluntaryDeductible: Number(form.voluntaryDeductible),
      };
      const { quote } = await api.calculateQuote(payload);
      setQuote(quote);
    } catch (e) {
      setErr(e.message);
    }
  }, [form]);

  useEffect(() => {
    const t = setTimeout(recalc, 350);
    return () => clearTimeout(t);
  }, [recalc]);

  const isComprehensive = form.coverageType === "comprehensive";
  const isCommercial = form.vehicleClass === "commercial";

  async function proceed() {
    setSaving(true);
    setErr(null);
    try {
      const payload = {
        ...form,
        engineCC: Number(form.engineCC),
        exShowroomPrice: Number(form.exShowroomPrice),
        claimFreeYears: Number(form.claimFreeYears),
        voluntaryDeductible: Number(form.voluntaryDeductible),
        vehicle: { ...form },
      };
      const res = await api.saveQuote(payload);
      update({
        quote: res.quote,
        quoteId: res.quoteId,
        vehicleId: res.vehicleId,
        vehicle: form,
      });
      navigate("/documents");
    } catch (e) {
      setErr(e.message);
    } finally {
      setSaving(false);
    }
  }

  const b = quote?.breakdown || {};

  return (
    <div className="fade-in">
      <div className="page-eyebrow">Step 1</div>
      <h1 className="page-title">Get an instant quote</h1>
      <p className="page-desc">
        Enter the vehicle details and the premium updates live. Third-party rates
        follow the regulator's slabs; own-damage is calculated from the vehicle's IDV.
      </p>

      <div className="layout-2col">
        <div>
          <div className="card">
            <h3 className="card__title">Vehicle & cover</h3>
            <div className="grid">
              <div className="field">
                <label>Vehicle type</label>
                <select value={form.vehicleClass} onChange={(e) => set("vehicleClass", e.target.value)}>
                  <option value="private_car">Private car</option>
                  <option value="two_wheeler">Two-wheeler</option>
                  <option value="commercial">Commercial</option>
                </select>
              </div>
              <div className="field">
                <label>Coverage</label>
                <select value={form.coverageType} onChange={(e) => set("coverageType", e.target.value)}>
                  <option value="comprehensive">Comprehensive (TP + OD)</option>
                  <option value="third_party">Third party only</option>
                </select>
              </div>
              {!isCommercial && (
                <div className="field">
                  <label>Engine (CC)</label>
                  <input type="number" value={form.engineCC} onChange={(e) => set("engineCC", e.target.value)} />
                </div>
              )}
              {isCommercial && (
                <div className="field">
                  <label>Gross vehicle weight (kg)</label>
                  <input type="number" value={form.grossVehicleWeight} onChange={(e) => set("grossVehicleWeight", e.target.value)} />
                </div>
              )}
              {isComprehensive && (
                <>
                  <div className="field">
                    <label>Ex-showroom price (₹)</label>
                    <input type="number" value={form.exShowroomPrice} onChange={(e) => set("exShowroomPrice", e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Registration date</label>
                    <input type="date" value={form.registrationDate} onChange={(e) => set("registrationDate", e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Claim-free years (NCB)</label>
                    <select value={form.claimFreeYears} onChange={(e) => set("claimFreeYears", e.target.value)}>
                      {[0, 1, 2, 3, 4, 5].map((y) => <option key={y} value={y}>{y} year{y !== 1 ? "s" : ""}</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <label>Voluntary deductible</label>
                    <select value={form.voluntaryDeductible} onChange={(e) => set("voluntaryDeductible", e.target.value)}>
                      {[0, 2500, 5000, 7500, 15000].map((d) => <option key={d} value={d}>{d === 0 ? "None" : inr(d)}</option>)}
                    </select>
                  </div>
                </>
              )}
            </div>
          </div>

          {isComprehensive && (
            <div className="card">
              <h3 className="card__title">Add-on covers</h3>
              <div className="addons">
                {ADDON_OPTIONS.map((a) => (
                  <label key={a.key} className={`addon ${form.addons.includes(a.key) ? "checked" : ""}`}>
                    <input
                      type="checkbox"
                      checked={form.addons.includes(a.key)}
                      onChange={() => toggleAddon(a.key)}
                    />
                    {a.label}
                  </label>
                ))}
              </div>
            </div>
          )}

          {err && <p className="error-text">{err}</p>}

          <div className="btn-row">
            <button className="btn btn--primary" onClick={proceed} disabled={saving || !quote}>
              {saving ? <span className="spinner" /> : "Accept & continue →"}
            </button>
            <span style={{ fontSize: 13, color: "var(--muted)" }}>
              Saves the quote and moves to document upload
            </span>
          </div>
        </div>

        {/* Live premium panel */}
        <div className="result">
          <div className="result__total">Total annual premium</div>
          <div className="result__amount">
            {quote ? inr(quote.totalPremium) : "—"} <small>incl. GST</small>
          </div>
          {quote && (
            <>
              {isComprehensive && (
                <div className="result__row">
                  <span>IDV (insured value)</span>
                  <span>{inr(quote.idv)}</span>
                </div>
              )}
              <div className="result__row">
                <span>Third-party premium</span>
                <span>{inr(b.thirdPartyPremium)}</span>
              </div>
              {isComprehensive && (
                <>
                  <div className="result__row">
                    <span>Own-damage premium</span>
                    <span>{inr(b.ownDamagePremium)}</span>
                  </div>
                  {b.ncbDiscount > 0 && (
                    <div className="result__row discount">
                      <span>NCB discount ({Math.round((b.ncbDiscountRate || 0) * 100)}%)</span>
                      <span>− {inr(b.ncbDiscount)}</span>
                    </div>
                  )}
                  {b.addonPremium > 0 && (
                    <div className="result__row">
                      <span>Add-on covers</span>
                      <span>{inr(b.addonPremium)}</span>
                    </div>
                  )}
                </>
              )}
              <div className="result__row">
                <span>GST (18%)</span>
                <span>{inr(quote.gst)}</span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
