/**
 * Quote routes.
 *   POST /api/quotes/calculate  — calculate premium without persisting (instant quote)
 *   POST /api/quotes            — persist a quote (creates vehicle + quote rows)
 *   GET  /api/quotes/:id        — fetch a saved quote
 */
const express = require("express");
const router = express.Router();
const db = require("../config/db");
const { calculateQuote } = require("../services/quoteEngine");

// Instant premium calculation — no DB write. Powers the live quote form.
router.post("/calculate", (req, res) => {
  try {
    const result = calculateQuote(req.body || {});
    res.json({ ok: true, quote: result });
  } catch (err) {
    console.error("Quote calculate error:", err);
    res.status(400).json({ ok: false, error: err.message });
  }
});

// Persist a quote: upsert the vehicle, then save the quote with breakdown.
router.post("/", async (req, res) => {
  const client = await db.pool.connect();
  try {
    const { vehicle = {}, ...quoteInput } = req.body || {};
    const result = calculateQuote(quoteInput);

    await client.query("BEGIN");

    const vRes = await client.query(
      `INSERT INTO vehicles
        (vehicle_class, registration_number, make, model, variant, fuel_type,
         engine_cc, gross_vehicle_weight, chassis_number, engine_number,
         registration_date, ex_showroom_price, city)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING id`,
      [
        vehicle.vehicle_class || quoteInput.vehicleClass || "private_car",
        vehicle.registration_number || null,
        vehicle.make || null,
        vehicle.model || null,
        vehicle.variant || null,
        vehicle.fuel_type || null,
        vehicle.engine_cc || quoteInput.engineCC || null,
        vehicle.gross_vehicle_weight || quoteInput.grossVehicleWeight || null,
        vehicle.chassis_number || null,
        vehicle.engine_number || null,
        vehicle.registration_date || quoteInput.registrationDate || null,
        vehicle.ex_showroom_price || quoteInput.exShowroomPrice || null,
        vehicle.city || null,
      ]
    );
    const vehicleId = vRes.rows[0].id;

    const qRes = await client.query(
      `INSERT INTO quotes
        (vehicle_id, coverage_type, idv, claim_free_years, voluntary_deductible,
         addons, net_premium, gst, total_premium, breakdown)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       RETURNING id, created_at`,
      [
        vehicleId,
        result.coverageType,
        result.idv,
        quoteInput.claimFreeYears || 0,
        quoteInput.voluntaryDeductible || 0,
        JSON.stringify(quoteInput.addons || []),
        result.netPremium,
        result.gst,
        result.totalPremium,
        JSON.stringify(result),
      ]
    );

    await client.query("COMMIT");
    res.status(201).json({
      ok: true,
      quoteId: qRes.rows[0].id,
      vehicleId,
      quote: result,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Quote persist error:", err);
    res.status(500).json({ ok: false, error: err.message });
  } finally {
    client.release();
  }
});

router.get("/:id", async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT q.*, row_to_json(v.*) AS vehicle
         FROM quotes q LEFT JOIN vehicles v ON v.id = q.vehicle_id
        WHERE q.id = $1`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ ok: false, error: "Quote not found" });
    res.json({ ok: true, quote: rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

module.exports = router;
