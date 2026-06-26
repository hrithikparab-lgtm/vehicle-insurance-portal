/**
 * Storage service — stores uploaded files as binary in Postgres.
 * Replaces S3 entirely. No AWS needed.
 *
 * Files are stored in the `file_storage` table (see schema.sql).
 * A unique file_id (UUID) is returned; use it to retrieve the file later.
 *
 * For the POC this is perfectly fine. Before production hand-off,
 * swap this module for an S3 or Render Disk implementation —
 * the interface (uploadBuffer / getFile) stays the same.
 */

const db = require("../config/db");
const { randomUUID } = require("crypto");

/**
 * Store a file buffer in Postgres.
 * @returns {{ fileId, filename, mimeType }}
 */
async function uploadBuffer(buffer, { docType = "misc", contentType, originalName }) {
  const fileId = randomUUID();
  const filename = `${docType}-${Date.now()}-${fileId}${
    originalName ? "-" + originalName : ""
  }`;

  await db.query(
    `INSERT INTO file_storage (id, filename, mime_type, doc_type, data)
     VALUES ($1, $2, $3, $4, $5)`,
    [fileId, filename, contentType, docType, buffer]
  );

  return {
    fileId,
    filename,
    mimeType: contentType,
    // Mirror the S3 interface so routes don't need to change
    key: fileId,
    url: `/api/files/${fileId}`,
  };
}

/**
 * Retrieve a file from Postgres by its id.
 * @returns {{ data: Buffer, mimeType: string, filename: string }}
 */
async function getFile(fileId) {
  const { rows } = await db.query(
    `SELECT filename, mime_type, data FROM file_storage WHERE id = $1`,
    [fileId]
  );
  if (!rows.length) return null;
  return {
    data: rows[0].data,
    mimeType: rows[0].mime_type,
    filename: rows[0].filename,
  };
}

module.exports = { uploadBuffer, getFile };
