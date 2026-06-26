/**
 * Policy service — issues a policy from an accepted quote:
 *   - generates a unique policy number
 *   - computes start/end dates (1-year term) and NCB carry-forward
 *   - renders a policy PDF (PDFKit) into a buffer
 *   - uploads the PDF to S3 (if configured) and returns its URL
 *
 * The PDF generation works regardless of AWS config; only the S3 upload
 * step depends on credentials. If S3 isn't configured, the PDF buffer is
 * still returned so the caller can stream it directly.
 */
const PDFDocument = require("pdfkit");
const storage = require("./storageService");

/** Policy number like VI-2026-000042 style, using a random-ish suffix. */
function generatePolicyNumber() {
  const year = new Date().getFullYear();
  const rand = Math.floor(100000 + Math.random() * 900000);
  return `VI-${year}-${rand}`;
}

/** NCB to carry into next renewal: bump one slab if no claim this term. */
function nextNCB(currentClaimFreeYears) {
  const slabs = [0, 20, 25, 35, 45, 50];
  const idx = Math.min((currentClaimFreeYears || 0) + 1, slabs.length - 1);
  return slabs[idx];
}

const inr = (n) =>
  "INR " + Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 });

/** Render a policy PDF to a Buffer. */
function renderPolicyPDF(policy) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50 });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    // Header
    doc.fontSize(20).text("Motor Insurance Policy", { align: "center" });
    doc.moveDown(0.3);
    doc.fontSize(10).fillColor("#666")
      .text("Policy Certificate — cum — Schedule", { align: "center" });
    doc.fillColor("#000").moveDown(1);

    // Policy meta
    doc.fontSize(11);
    const line = (label, value) => {
      doc.font("Helvetica-Bold").text(label, { continued: true });
      doc.font("Helvetica").text("  " + (value ?? "-"));
    };
    line("Policy Number:", policy.policyNumber);
    line("Coverage Type:", policy.coverageType === "comprehensive" ? "Comprehensive (TP + OD)" : "Third Party");
    line("Policy Period:", `${policy.startDate}  to  ${policy.endDate}`);
    doc.moveDown(0.5);

    // Insured / vehicle
    doc.font("Helvetica-Bold").fontSize(13).text("Insured & Vehicle Details");
    doc.moveDown(0.3).fontSize(11);
    line("Owner Name:", policy.ownerName);
    line("Registration No:", policy.registrationNumber);
    line("Make / Model:", `${policy.make || "-"} ${policy.model || ""}`.trim());
    line("Engine CC:", policy.engineCC);
    line("Chassis No:", policy.chassisNumber);
    line("Engine No:", policy.engineNumber);
    doc.moveDown(0.5);

    // Coverage / financials
    doc.font("Helvetica-Bold").fontSize(13).text("Coverage & Premium");
    doc.moveDown(0.3).fontSize(11);
    line("Insured Declared Value (IDV):", inr(policy.idv));
    if (policy.breakdown) {
      const b = policy.breakdown;
      line("Third Party Premium:", inr(b.thirdPartyPremium));
      if (policy.coverageType === "comprehensive") {
        line("Own Damage Premium:", inr(b.ownDamagePremium));
        line("Add-on Premium:", inr(b.addonPremium));
      }
    }
    line("Net Premium:", inr(policy.netPremium));
    line("GST (18%):", inr(policy.gst));
    doc.font("Helvetica-Bold");
    line("Total Premium Paid:", inr(policy.totalPremium));
    doc.font("Helvetica").moveDown(0.5);

    // Add-ons
    if (policy.addonDetail && policy.addonDetail.length) {
      doc.font("Helvetica-Bold").fontSize(13).text("Add-on Covers");
      doc.moveDown(0.3).fontSize(11).font("Helvetica");
      policy.addonDetail.forEach((a) => doc.text(`• ${a.label} — ${inr(a.premium)}`));
      doc.moveDown(0.5);
    }

    // NCB
    doc.fontSize(11);
    line("No Claim Bonus (next renewal):", `${policy.ncbCarryForward}%`);
    doc.moveDown(1);

    // Footer
    doc.fontSize(8).fillColor("#888").text(
      "This is a system-generated policy document issued for demonstration purposes (Phase 1 POC). " +
      "Coverage, terms, and rates are based on reference values and are subject to the insurer's actual policy wording.",
      { align: "justify" }
    );

    doc.end();
  });
}

/**
 * Issue a policy: build the policy object, render PDF, upload to S3.
 * @returns {{ policy, pdfBuffer, pdfUrl }}
 */
async function issuePolicy({ quote, vehicle, customer }) {
  const policyNumber = generatePolicyNumber();
  const start = new Date();
  const end = new Date(start);
  end.setFullYear(end.getFullYear() + 1);
  end.setDate(end.getDate() - 1);

  const fmt = (d) => d.toISOString().slice(0, 10);

  const breakdown = quote.breakdown || {};
  const policy = {
    policyNumber,
    coverageType: quote.coverage_type || quote.coverageType,
    idv: quote.idv,
    netPremium: quote.net_premium ?? quote.netPremium,
    gst: quote.gst,
    totalPremium: quote.total_premium ?? quote.totalPremium,
    breakdown,
    addonDetail: quote.addonDetail || (quote.breakdown && quote.breakdown.addonDetail) || [],
    startDate: fmt(start),
    endDate: fmt(end),
    ncbCarryForward: nextNCB(quote.claim_free_years ?? quote.claimFreeYears),
    ownerName: customer?.full_name || vehicle?.owner_name || "-",
    registrationNumber: vehicle?.registration_number,
    make: vehicle?.make,
    model: vehicle?.model,
    engineCC: vehicle?.engine_cc,
    chassisNumber: vehicle?.chassis_number,
    engineNumber: vehicle?.engine_number,
  };

  const pdfBuffer = await renderPolicyPDF(policy);

  let pdfUrl = null;
  try {
    const uploaded = await storage.uploadBuffer(pdfBuffer, {
      docType: "policies",
      contentType: "application/pdf",
      originalName: `${policyNumber}.pdf`,
    });
    pdfUrl = uploaded.url; // served via /api/files/:id
  } catch (err) {
    console.error("Policy PDF upload error:", err);
    // Without S3 we still return the buffer; caller can stream it.
  }

  return { policy, pdfBuffer, pdfUrl };
}

module.exports = { issuePolicy, generatePolicyNumber, renderPolicyPDF, nextNCB };
