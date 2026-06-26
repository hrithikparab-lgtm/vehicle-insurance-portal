/**
 * Policy routes.
 *   POST /api/policies/issue        — issue a policy from a saved quote
 *   GET  /api/policies/:id          — fetch policy record
 *   GET  /api/policies/:id/pdf      — download/stream the policy PDF
 */
const express = require("express");
const router = express.Router();
const db = require("../config/db");
const { issuePolicy, renderPolicyPDF } = require("../services/policyService");

// In-memory cache of freshly generated PDF buffers, so the /pdf endpoint can
// stream even when S3 isn't configured yet. Keyed by policy id. POC-only.
const pdfCache = new Map();

router.post("/issue", async (req, res) => {
  const client = await db.pool.connect();
  try {
    const { quoteId, customer } = req.body || {};
    if (!quoteId) return res.status(400).json({ ok: false, error: "quoteId required" });

    // Load quote + vehicle
    const { rows } = await client.query(
      `SELECT q.*, row_to_json(v.*) AS vehicle
         FROM quotes q LEFT JOIN vehicles v ON v.id = q.vehicle_id
        WHERE q.id = $1`,
      [quoteId]
    );
    if (!rows.length) return res.status(404).json({ ok: false, error: "Quote not found" });
    const quoteRow = rows[0];
    const vehicle = quoteRow.vehicle || {};

    // Merge persisted breakdown so PDF has full detail
    const quote = { ...quoteRow, breakdown: quoteRow.breakdown || {} };
    if (quoteRow.breakdown && quoteRow.breakdown.addonDetail) {
      quote.addonDetail = quoteRow.breakdown.addonDetail;
    }

    await client.query("BEGIN");

    // Upsert customer if details provided
    let customerId = vehicle.customer_id || null;
    if (customer && (customer.full_name || customer.email || customer.phone)) {
      const cRes = await client.query(
        `INSERT INTO customers (full_name, email, phone, dl_number)
         VALUES ($1,$2,$3,$4) RETURNING id`,
        [customer.full_name || null, customer.email || null, customer.phone || null, customer.dl_number || null]
      );
      customerId = cRes.rows[0].id;
    }

    const { policy, pdfBuffer, pdfUrl } = await issuePolicy({
      quote,
      vehicle,
      customer: customer || {},
    });

    const pRes = await client.query(
      `INSERT INTO policies
        (quote_id, vehicle_id, customer_id, policy_number, coverage_type, idv,
         total_premium, start_date, end_date, ncb_carry_forward, pdf_url, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'active')
       RETURNING id, created_at`,
      [
        quoteId, quoteRow.vehicle_id, customerId, policy.policyNumber,
        policy.coverageType, policy.idv, policy.totalPremium,
        policy.startDate, policy.endDate, policy.ncbCarryForward, pdfUrl,
      ]
    );
    const policyId = pRes.rows[0].id;

    // Mark quote accepted
    await client.query(`UPDATE quotes SET status='accepted' WHERE id=$1`, [quoteId]);
    await client.query("COMMIT");

    // Cache the PDF buffer for streaming if S3 isn't set up
    pdfCache.set(policyId, pdfBuffer);

    res.status(201).json({
      ok: true,
      policyId,
      policyNumber: policy.policyNumber,
      pdfUrl,
      pdfDownloadPath: `/api/policies/${policyId}/pdf`,
      policy,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Policy issue error:", err);
    res.status(500).json({ ok: false, error: err.message });
  } finally {
    client.release();
  }
});

router.get("/:id", async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT p.*, row_to_json(v.*) AS vehicle, row_to_json(c.*) AS customer
         FROM policies p
         LEFT JOIN vehicles v ON v.id = p.vehicle_id
         LEFT JOIN customers c ON c.id = p.customer_id
        WHERE p.id = $1`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ ok: false, error: "Policy not found" });
    res.json({ ok: true, policy: rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.get("/:id/pdf", async (req, res) => {
  try {
    // Prefer cached buffer (fresh issue); else regenerate from DB record.
    let buffer = pdfCache.get(req.params.id);

    if (!buffer) {
      const { rows } = await db.query(
        `SELECT p.*, row_to_json(v.*) AS vehicle, row_to_json(c.*) AS customer,
                q.breakdown, q.net_premium, q.gst, q.claim_free_years
           FROM policies p
           LEFT JOIN vehicles v ON v.id = p.vehicle_id
           LEFT JOIN customers c ON c.id = p.customer_id
           LEFT JOIN quotes q ON q.id = p.quote_id
          WHERE p.id = $1`,
        [req.params.id]
      );
      if (!rows.length) return res.status(404).json({ ok: false, error: "Policy not found" });
      const r = rows[0];
      buffer = await renderPolicyPDF({
        policyNumber: r.policy_number,
        coverageType: r.coverage_type,
        idv: r.idv,
        netPremium: r.net_premium,
        gst: r.gst,
        totalPremium: r.total_premium,
        breakdown: r.breakdown || {},
        addonDetail: (r.breakdown && r.breakdown.addonDetail) || [],
        startDate: r.start_date,
        endDate: r.end_date,
        ncbCarryForward: r.ncb_carry_forward,
        ownerName: r.customer?.full_name || "-",
        registrationNumber: r.vehicle?.registration_number,
        make: r.vehicle?.make,
        model: r.vehicle?.model,
        engineCC: r.vehicle?.engine_cc,
        chassisNumber: r.vehicle?.chassis_number,
        engineNumber: r.vehicle?.engine_number,
      });
    }

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="policy-${req.params.id}.pdf"`);
    res.send(buffer);
  } catch (err) {
    console.error("Policy PDF error:", err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

module.exports = router;
