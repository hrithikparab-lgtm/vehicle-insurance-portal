/**
 * API client — thin wrapper around fetch for the insurance backend.
 * Base URL comes from VITE_API_BASE (set per environment in Render).
 */
const BASE = import.meta.env.VITE_API_BASE || "http://localhost:4000";

async function request(path, { method = "GET", body, isForm } = {}) {
  const opts = { method, headers: {} };
  if (body && !isForm) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  } else if (isForm) {
    opts.body = body; // FormData
  }
  const res = await fetch(`${BASE}${path}`, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export const api = {
  base: BASE,
  calculateQuote: (input) => request("/api/quotes/calculate", { method: "POST", body: input }),
  saveQuote: (input) => request("/api/quotes", { method: "POST", body: input }),
  uploadDocument: (docType, file, vehicleId) => {
    const fd = new FormData();
    fd.append("file", file);
    if (vehicleId) fd.append("vehicleId", vehicleId);
    return request(`/api/documents/${docType}`, { method: "POST", body: fd, isForm: true });
  },
  issuePolicy: (quoteId, customer) =>
    request("/api/policies/issue", { method: "POST", body: { quoteId, customer } }),
  raiseClaim: (policyId, incidentDate, description) =>
    request("/api/claims", { method: "POST", body: { policyId, incidentDate, description } }),
  uploadClaimPhoto: (claimId, file) => {
    const fd = new FormData();
    fd.append("file", file);
    return request(`/api/claims/${claimId}/photo`, { method: "POST", body: fd, isForm: true });
  },
};
