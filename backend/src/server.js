/**
 * Vehicle Insurance Portal — API server.
 * Hosted on Render (Web Service).
 * Frontend is a separate Render Static Site.
 *
 * Storage : Postgres (file_storage table)
 * AI      : Claude API directly (api.anthropic.com)
 * No AWS required.
 */
require("dotenv").config();
const express  = require("express");
const cors     = require("cors");
const http     = require("http");
const { Server } = require("socket.io");

const quoteRoutes    = require("./routes/quotes");
const documentRoutes = require("./routes/documents");
const policyRoutes   = require("./routes/policies");
const claimRoutes    = require("./routes/claims");
const storage        = require("./services/storageService");

const app    = express();
const server = http.createServer(app);

// CORS — allow one or more comma-separated frontend origins (FRONTEND_ORIGIN)
const allowedOrigins = (process.env.FRONTEND_ORIGIN || "*")
  .split(",")
  .map((o) => o.trim().replace(/\/$/, "")) // tolerate spaces / trailing slashes
  .filter(Boolean);

function corsOriginCheck(origin, callback) {
  // allow non-browser tools (no Origin header), a wildcard list, or any listed origin
  if (!origin || allowedOrigins.includes("*") || allowedOrigins.includes(origin)) {
    return callback(null, true); // reflects the caller's origin (valid with credentials)
  }
  return callback(new Error(`Origin ${origin} not allowed by CORS`));
}
app.use(cors({ origin: corsOriginCheck, credentials: true }));
app.use(express.json({ limit: "2mb" }));

// Socket.io
const io = new Server(server, {
  cors: { origin: corsOriginCheck, credentials: true },
});
io.on("connection", (socket) => {
  console.log("Client connected:", socket.id);
  socket.on("disconnect", () => console.log("Client disconnected:", socket.id));
});
app.set("io", io);

// Health check
app.get("/health", (req, res) =>
  res.json({ ok: true, service: "vehicle-insurance-api", time: new Date().toISOString() })
);

// Serve stored files (RC scans, photos, policy PDFs) from Postgres
app.get("/api/files/:fileId", async (req, res) => {
  try {
    const file = await storage.getFile(req.params.fileId);
    if (!file) return res.status(404).json({ ok: false, error: "File not found" });
    res.setHeader("Content-Type", file.mimeType || "application/octet-stream");
    res.setHeader("Content-Disposition", `inline; filename="${file.filename}"`);
    res.send(file.data);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Routes
app.use("/api/quotes",    quoteRoutes);
app.use("/api/documents", documentRoutes);
app.use("/api/policies",  policyRoutes);
app.use("/api/claims",    claimRoutes);

// 404 + error fallback
app.use((req, res) => res.status(404).json({ ok: false, error: "Not found" }));
app.use((err, req, res, next) => {
  console.error("Unhandled error:", err);
  res.status(500).json({ ok: false, error: "Internal server error" });
});

const PORT = process.env.PORT || 4000;
server.listen(PORT, () =>
  console.log(`Vehicle insurance API listening on port ${PORT}`)
);

module.exports = { app, server };
