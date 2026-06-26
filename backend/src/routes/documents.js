/**
 * Document routes — upload a document/photo, store in Postgres,
 * and run AI extraction via Claude API.
 *
 *   POST /api/documents/:docType   (multipart, field name "file")
 *     docType ∈ rc | dl | prev_policy | inspection | claim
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

const EXTRACTORS = {
  rc:          claude.extractRC,
  dl:          claude.extractDL,
  prev_policy: claude.extractPrevPolicy,
  inspection:  claude.analyseInspectionPhoto,
  claim:       claude.analyseClaimPhoto,
};

router.post("/:docType", upload.single("file"), async (req, res) => {
  const { docType } = req.params;
  const { vehicleId } = req.body;

  if (!EXTRACTORS[docType])
    return res.status(400).json({ ok: false, error: `Unknown docType: ${docType}` });
  if (!req.file)
    return res.status(400).json({ ok: false, error: "No file uploaded (field name must be 'file')" });

  // 1) Store file in Postgres
  let fileId, fileUrl;
  try {
    const uploaded = await storage.uploadBuffer(req.file.buffer, {
      docType,
      contentType: req.file.mimetype,
      originalName: req.file.originalname,
    });
    fileId  = uploaded.fileId;
    fileUrl = uploaded.url;
  } catch (err) {
    console.error("Storage error:", err);
    return res.status(500).json({ ok: false, error: err.message, stage: "storage" });
  }

  // 2) AI extraction via Claude API
  let extracted = null, extractionStatus = "done";
  try {
    extracted = await EXTRACTORS[docType](req.file.buffer, req.file.mimetype);
  } catch (err) {
    extractionStatus = err.code === "CLAUDE_NOT_CONFIGURED" ? "pending" : "failed";
    if (extractionStatus === "failed") console.error("Claude extraction error:", err);
  }

  // 3) Persist document record
  let documentId = null;
  if (vehicleId) {
    try {
      const { rows } = await db.query(
        `INSERT INTO documents
           (vehicle_id, doc_type, s3_key, s3_url, extracted_data, extraction_status)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [vehicleId, docType, fileId, fileUrl,
         extracted ? JSON.stringify(extracted) : null, extractionStatus]
      );
      documentId = rows[0].id;
    } catch (err) {
      console.error("Document record error:", err);
    }
  }

  res.json({ ok: true, documentId, docType, fileId, fileUrl, extractionStatus, extracted });
});

// Serve a stored file by its id
router.get("/file/:fileId", async (req, res) => {
  try {
    const file = await require("../services/storageService").getFile(req.params.fileId);
    if (!file) return res.status(404).json({ ok: false, error: "File not found" });
    res.setHeader("Content-Type", file.mimeType || "application/octet-stream");
    res.send(file.data);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

module.exports = router;
