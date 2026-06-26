/**
 * Claims routes.
 *   POST  /api/claims                  — raise a claim
 *   POST  /api/claims/:id/photo        — upload photo + AI severity assessment
 *   PATCH /api/claims/:id/status       — update status (emits Socket.io)
 *   GET   /api/claims/:id              — fetch claim
 */
const express = require("express");
const multer  = require("multer");
const router  = express.Router();
const db      = require("../config/db");
const storage = require("../services/storageService");
const claude  = require("../services/claudeService");

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

function generateClaimNumber() {
  const year = new Date().getFullYear();
  const rand = Math.floor(100000 + Math.random() * 900000);
  return `CLM-${year}-${rand}`;
}

// Raise a claim
router.post("/", async (req, res) => {
  try {
    const { policyId, incidentDate, description } = req.body || {};
    if (!policyId) return res.status(400).json({ ok: false, error: "policyId required" });

    const claimNumber = generateClaimNumber();
    const { rows } = await db.query(
      `INSERT INTO claims (policy_id, claim_number, incident_date, description, status)
       VALUES ($1,$2,$3,$4,'raised') RETURNING *`,
      [policyId, claimNumber, incidentDate || null, description || null]
    );
    req.app.get("io")?.emit("claim:update", { claimId: rows[0].id, status: "raised" });
    res.status(201).json({ ok: true, claim: rows[0] });
  } catch (err) {
    console.error("Raise claim error:", err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Upload accident photo + AI assessment
router.post("/:id/photo", upload.single("file"), async (req, res) => {
  const claimId = req.params.id;
  if (!req.file) return res.status(400).json({ ok: false, error: "No file (field 'file')" });

  // Store in Postgres
  let fileId, fileUrl;
  try {
    const up = await storage.uploadBuffer(req.file.buffer, {
      docType: "claim",
      contentType: req.file.mimetype,
      originalName: req.file.originalname,
    });
    fileId  = up.fileId;
    fileUrl = up.url;
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message, stage: "storage" });
  }

  // AI assessment
  let assessment = null, extractionStatus = "done";
  try {
    assessment = await claude.analyseClaimPhoto(req.file.buffer, req.file.mimetype);
  } catch (err) {
    extractionStatus = err.code === "CLAUDE_NOT_CONFIGURED" ? "pending" : "failed";
  }

  // Persist photo record + update claim
  try {
    const polRes = await db.query(
      `SELECT vehicle_id FROM policies WHERE id=(SELECT policy_id FROM claims WHERE id=$1)`,
      [claimId]
    );
    const vehicleId = polRes.rows[0]?.vehicle_id || null;
    if (vehicleId) {
      await db.query(
        `INSERT INTO documents (vehicle_id, doc_type, s3_key, s3_url, extracted_data, extraction_status)
         VALUES ($1,'claim',$2,$3,$4,$5)`,
        [vehicleId, fileId, fileUrl,
         assessment ? JSON.stringify(assessment) : null, extractionStatus]
      );
    }
    if (assessment?.severity) {
      await db.query(
        `UPDATE claims SET ai_severity=$1, ai_assessment=$2 WHERE id=$3`,
        [assessment.severity, JSON.stringify(assessment), claimId]
      );
    }
  } catch (err) {
    console.error("Claim photo persist error:", err);
  }

  req.app.get("io")?.emit("claim:update", { claimId, assessment });
  res.json({ ok: true, claimId, fileId, extractionStatus, assessment });
});

// Update claim status
router.patch("/:id/status", async (req, res) => {
  try {
    const { status, surveyorName } = req.body || {};
    const valid = ["raised","surveyor_assigned","approved","settled","rejected"];
    if (!valid.includes(status))
      return res.status(400).json({ ok: false, error: `status must be one of ${valid.join(", ")}` });

    const { rows } = await db.query(
      `UPDATE claims SET status=$1, surveyor_name=COALESCE($2, surveyor_name)
       WHERE id=$3 RETURNING *`,
      [status, surveyorName || null, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ ok: false, error: "Claim not found" });

    req.app.get("io")?.emit("claim:update", { claimId: req.params.id, status });
    res.json({ ok: true, claim: rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.get("/:id", async (req, res) => {
  try {
    const { rows } = await db.query(`SELECT * FROM claims WHERE id=$1`, [req.params.id]);
    if (!rows.length) return res.status(404).json({ ok: false, error: "Claim not found" });
    res.json({ ok: true, claim: rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

module.exports = router;
